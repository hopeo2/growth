# import built-in & third-party modules
import math
import time
from random import randint

import requests

# import exceptions
from selenium.common.exceptions import NoSuchElementException, WebDriverException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from .settings import Settings

# import InstaPy modules
from .quota_supervisor import quota_supervisor
from .util import (
    click_element,
    get_action_delay,
    update_activity,
    web_address_navigator,
)
from .xpath import read_xpath

# The web app id Instagram's own frontend sends with API requests. Story likes
# are not exposed through ``watch_story``, so they are sent to the same web API
# the browser uses instead of guessing fragile DOM selectors.
_IG_WEB_APP_ID = "936619743392459"
_STORY_LIKE_ENDPOINTS = (
    "https://www.instagram.com/api/v1/web/likes/{}/like/",
    "https://www.instagram.com/api/v1/media/{}/like/",
)


class StoryRateLimitError(Exception):
    """Instagram answered a story request with HTTP 429.

    Carries the optional ``Retry-After`` value so the caller can wait at least
    as long as Instagram asked before trying the next account.
    """

    def __init__(self, retry_after=None):
        self.retry_after = retry_after
        super(StoryRateLimitError, self).__init__("Instagram rate limited stories")


def _retry_after(response):
    """Return the response's ``Retry-After`` header in seconds, if any."""
    headers = getattr(response, "headers", None) or {}
    raw = headers.get("Retry-After")
    if not raw:
        return None
    try:
        return max(0, int(raw))
    except (TypeError, ValueError):
        return None


def _like_story_item(session, csrftoken, item, logger):
    """Like a single story item; return ``ok``, ``quota`` or ``error``."""
    media_id = item.get("id")
    if not media_id:
        return "error"
    if item.get("has_liked"):
        return "skip"

    # Story likes are real likes: respect the same hourly/daily like quota as
    # post likes so they cannot silently exceed the configured safety caps.
    if quota_supervisor("likes") == "jump":
        return "quota"

    headers = {
        "User-Agent": Settings.user_agent,
        "X-CSRFToken": csrftoken,
        "X-IG-App-ID": _IG_WEB_APP_ID,
        "X-IG-WWW-Claim": "0",
        "X-ASBD-ID": "129477",
        "X-Requested-With": "XMLHttpRequest",
        "Referer": "https://www.instagram.com/",
        "Origin": "https://www.instagram.com",
        "Content-Type": "application/x-www-form-urlencoded",
    }

    last_status = None
    for endpoint in _STORY_LIKE_ENDPOINTS:
        try:
            response = session.post(
                endpoint.format(media_id),
                headers=headers,
                data={},
                timeout=30,
            )
        except requests.RequestException as exc:
            logger.info("Unable to like story: {}".format(exc))
            return "error"

        last_status = response.status_code
        if response.status_code in (200, 201):
            return "ok"

        # Try the next endpoint only when the first one is not available.
        if response.status_code not in (400, 404):
            break

    logger.info("Instagram refused the story like (HTTP {})".format(last_status))
    return "error"


def _api_headers(csrftoken):
    return {
        "User-Agent": Settings.user_agent,
        "X-CSRFToken": csrftoken,
        "X-IG-App-ID": _IG_WEB_APP_ID,
        "X-IG-WWW-Claim": "0",
        "X-ASBD-ID": "129477",
        "X-Requested-With": "XMLHttpRequest",
        "Referer": "https://www.instagram.com/",
        "Origin": "https://www.instagram.com",
    }


def _fetch_user_id(session, headers, username, logger):
    """Resolve a username to its numeric id through Instagram's web API."""
    try:
        response = session.get(
            "https://www.instagram.com/api/v1/users/web_profile_info/",
            params={"username": username},
            headers=headers,
            timeout=30,
        )
    except requests.RequestException as exc:
        logger.info("Unable to look up '{}': {}".format(username, exc))
        return None

    if response.status_code == 429:
        raise StoryRateLimitError(_retry_after(response))

    if response.status_code != 200:
        logger.info(
            "Profile lookup for '{}' returned HTTP {}".format(
                username, response.status_code
            )
        )
        return None

    try:
        user = (response.json().get("data") or {}).get("user") or {}
    except ValueError:
        return None

    user_id = user.get("id")
    return str(user_id) if user_id else None


def _fetch_story_media_from_api(session, headers, username, logger):
    """Fetch a user's active reels through the private web API.

    The legacy GraphQL query used below has been retired by Instagram, so this
    is the fallback that keeps story viewing (and liking) working.
    """
    user_id = _fetch_user_id(session, headers, username, logger)
    if not user_id:
        return None

    try:
        response = session.get(
            "https://www.instagram.com/api/v1/feed/reels_media/",
            params={"reel_ids": user_id},
            headers=headers,
            timeout=30,
        )
    except requests.RequestException as exc:
        logger.info("Unable to load stories of '{}': {}".format(username, exc))
        return None

    if response.status_code == 429:
        raise StoryRateLimitError(_retry_after(response))

    if response.status_code != 200:
        logger.info(
            "Stories for '{}' returned HTTP {}".format(
                username, response.status_code
            )
        )
        return None

    try:
        payload = response.json()
    except ValueError:
        return None

    return _story_media_from_payload(payload, user_id)


def _story_media_from_payload(payload, reel_id=None):
    """Turn a ``reels_media`` API payload into the normalized media dict."""
    if not isinstance(payload, dict):
        return None

    reels = payload.get("reels") or {}
    media = reels.get(reel_id) if reel_id else None
    if media is None and reels:
        media = next(iter(reels.values()))
    if not isinstance(media, dict):
        return None

    # The private API uses ``taken_at`` while the web GraphQL response uses
    # ``taken_at_timestamp``. Normalize so the shared code below is simple.
    items = []
    for item in media.get("items") or []:
        if not isinstance(item, dict):
            continue
        item = dict(item)
        item.setdefault("taken_at_timestamp", item.get("taken_at") or 0)
        items.append(item)
    media["items"] = items
    media.setdefault("seen", 0)
    media["_reel_id"] = reel_id
    return media


def get_story_data(
    browser,
    elem,
    action_type,
    logger,
    simulate=False,
    like=False,
    like_percentage=100,
    logfolder=None,
):
    """
    get the JSON data from the graphql URL
    output the amount of segments we can watch
    """

    # if things change in the future, modify here:
    query_hash = "cda12de4f7fd3719c0569ce03589f4c4"
    elem_id = ""
    story_owner = elem
    reel_id = None

    cookies = browser.get_cookies()
    session = requests.Session()
    csrftoken = ""

    # prepare the cookies for the requests session
    for cookie in cookies:
        all_args = {
            "name": cookie["name"],
            "value": cookie["value"],
            "domain": cookie["domain"],
            "secure": cookie["secure"],
            "rest": {"HttpOnly": cookie["httpOnly"]},
            "path": cookie["path"],
        }
        if cookie["name"] == "csrftoken":
            csrftoken = cookie["value"]
        if not (cookie["name"] == "urlgen") and not (cookie["name"] == "rur"):
            all_args["expires"] = cookie.get("expiry")

        session.cookies.set(**all_args)

    if action_type == "user":
        try:
            reel_id = browser.execute_script(
                "return window.__additionalData[Object.keys(window.__additionalData)[0]].data.graphql.user.id"
            )
            # correct formating for elem_id
            elem_id = '"' + str(reel_id) + '"'
            # and elem needs to be nothing
            elem = ""
        except WebDriverException:
            try:
                reel_id = browser.execute_script(
                    "return window._sharedData."
                    "entry_data.ProfilePage[0]."
                    "graphql.user.id"
                )
                # correct formatting for elem_id
                elem_id = '"' + str(reel_id) + '"'
                # and elem needs to be nothing
                elem = ""
            except WebDriverException:
                # Modern Instagram no longer exposes either global; the web
                # API fallback below resolves the user id instead.
                elem = ""
    else:
        reel_id = "tag:{}".format(elem)

    graphql_query_url = (
        "https://www.instagram.com/graphql/query/?query_hash={}"
        '&variables={{"reel_ids":[{}],"tag_names":["{}"],"location_ids":[],'
        '"highlight_reel_ids":[],"precomposed_overlay":false,"show_story_viewer_list":true,'
        '"story_viewer_fetch_count":50,"story_viewer_cursor":"",'
        '"stories_video_dash_manifest":false}}'.format(query_hash, elem_id, elem)
    )

    headers = {
        "User-Agent": Settings.user_agent,
        "X-Requested-With": "XMLHttpRequest",
        "SameSite": "Strict",
    }

    media = None
    try:
        data = session.get(graphql_query_url, headers=headers, timeout=30)
        if data.status_code == 429:
            raise StoryRateLimitError(_retry_after(data))
        response = data.json()
        update_activity(browser, state=None)
        if isinstance(response, dict) and response.get("status") == "ok":
            reels_media = (response.get("data") or {}).get("reels_media") or []
            if reels_media:
                media = reels_media[0]
    except StoryRateLimitError as exc:
        return {
            "status": "rate_limited",
            "reels_cnt": 0,
            "liked_cnt": 0,
            "retry_after": exc.retry_after,
        }
    except (ValueError, requests.RequestException):
        media = None

    # The old GraphQL query hash is frequently retired. Fall back to the same
    # private web API the browser uses so stories keep working.
    if media is None and action_type == "user":
        try:
            media = _fetch_story_media_from_api(
                session, _api_headers(csrftoken), story_owner, logger
            )
        except StoryRateLimitError as exc:
            return {
                "status": "rate_limited",
                "reels_cnt": 0,
                "liked_cnt": 0,
                "retry_after": exc.retry_after,
            }
        if media is not None:
            reel_id = media.pop("_reel_id", reel_id) or reel_id

    if media is None:
        return {"status": "not_ok", "reels_cnt": 0, "liked_cnt": 0}

    reels_cnt = 0
    liked_cnt = 0

    seen = 0
    if action_type != "tag" and media.get("seen") is not None:
        seen = media["seen"]

    # Snapshot the unseen items before the "seen" loop reassigns `response`.
    items = [
        item
        for item in media.get("items", [])
        if item.get("taken_at_timestamp", 0) > seen
    ]
    if not items:
        return {"status": "ok", "reels_cnt": 0, "liked_cnt": 0}

    index = 1
    if simulate is True:
        seen_headers = {
            "User-Agent": Settings.user_agent,
            "X-CSRFToken": csrftoken,
            "X-Requested-With": "XMLHttpRequest",
            "Content-Type": "application/x-www-form-urlencoded",
            "SameSite": "Strict",
        }
        for item in items:
            media_id = item.get("id")
            if not media_id:
                continue
            session.post(
                "https://www.instagram.com/stories/reel/seen",
                data={
                    "reelMediaId": media_id,
                    "reelMediaOwnerId": (item.get("owner") or {}).get("id", ""),
                    "reelId": reel_id,
                    "reelMediaTakenAt": item.get("taken_at_timestamp", 0),
                    "viewSeenAt": math.floor(time.time()),
                },
                headers=seen_headers,
            )
            logger.info("  --> simulated watch reel # {}".format(index))
            update_activity()
            index += 1
            time.sleep(randint(3, 6))
            reels_cnt += 1
    else:
        story_elem = browser.find_element(
            By.XPATH,
            read_xpath(
                watch_story.__name__ + "_for_{}".format(action_type),
                "explore_stories",
            ),
        )

        click_element(browser, story_elem)

        logger.info("Watching stories...")
        for _item in items:
            time.sleep(2)
            if index == 1:
                try:
                    next_elem = browser.find_element(
                        By.XPATH,
                        read_xpath(watch_story.__name__, "next_first"),
                    )
                except NoSuchElementException:
                    continue
            else:
                try:
                    next_elem = browser.find_element(
                        By.XPATH, read_xpath(watch_story.__name__, "next")
                    )
                except NoSuchElementException:
                    continue
            click_element(browser, next_elem)
            reels_cnt += 1
            index += 1

    if like and like_percentage > 0:
        # The story itself was just opened; wait before the first like too.
        time.sleep(get_action_delay("story"))
        for item in items:
            if max_likes is not None and liked_cnt >= max_likes:
                logger.info("Story like limit reached; stopping story likes")
                break
            # A percentage mirrors the rest of InstaPy: 100 likes every story,
            # 50 likes roughly half of them.
            if randint(1, 100) > like_percentage:
                continue

            result = _like_story_item(session, csrftoken, item, logger)
            if result == "quota":
                logger.info("Like quota reached; stopping story likes")
                break
            if result != "ok":
                continue

            liked_cnt += 1
            update_activity(
                browser,
                action="likes",
                state=None,
                logfolder=logfolder,
                logger=logger,
            )
            logger.info("Liked story of {}".format(story_owner))
            time.sleep(get_action_delay("story"))

    return {"status": "ok", "reels_cnt": reels_cnt, "liked_cnt": liked_cnt}


# The direct story viewer is the only story source Instagram still serves to
# the web client: the old `feed/reels_media` API answers with the logged-out
# 404 page, so story metadata cannot be read from it anymore.
_STORY_ITEM_LIMIT = 30


def _click_first(browser, xpath):
    """Click the first matching element; return True when one was clicked."""
    try:
        elements = browser.find_elements(By.XPATH, xpath)
    except Exception:
        return False

    for element in elements:
        try:
            element.click()
            return True
        except Exception:
            continue
    return False


def _advance_story(browser):
    """Move to the next story segment."""
    try:
        body = browser.find_element(By.TAG_NAME, "body")
        body.send_keys(Keys.ARROW_RIGHT)
        return True
    except Exception:
        return _click_first(
            browser, "//div[@role='button'][@aria-label='Next']"
        )


def _like_current_story(browser, logger, username):
    """Like the open story segment."""
    xpath = (
        "//*[local-name()='svg'][@aria-label='Like']"
        "/ancestor::div[@role='button'][1]"
        " | //*[local-name()='svg'][@aria-label='Like']"
    )
    if _click_first(browser, xpath):
        logger.info("Liked story of {}".format(username))
        return True
    return False


def _watch_story_for_user_in_dom(
    browser,
    username,
    logger,
    like=False,
    like_percentage=100,
    max_likes=None,
    logfolder=None,
):
    """Watch a user's active stories straight from the story viewer.

    ``/stories/<username>/`` redirects to the profile when the user has no
    active stories, so that also tells us whether there is anything to watch.
    """
    story_link = "https://www.instagram.com/stories/{}/".format(username)
    web_address_navigator(browser, story_link)
    time.sleep(randint(2, 4))

    if "/stories/" not in (browser.current_url or ""):
        return {"status": "ok", "reels_cnt": 0, "liked_cnt": 0}

    # The preview screen asks the viewer to confirm before loading the story.
    _click_first(
        browser, "//div[@role='button'][contains(., 'View story')]"
    )
    time.sleep(randint(1, 2))

    reels_cnt = 0
    liked_cnt = 0

    for _ in range(_STORY_ITEM_LIMIT):
        if "/stories/" not in (browser.current_url or ""):
            break

        reels_cnt += 1

        if like and (max_likes is None or liked_cnt < max_likes):
            if randint(1, 100) <= like_percentage:
                if _like_current_story(browser, logger, username):
                    liked_cnt += 1
                    update_activity(
                        browser,
                        action="likes",
                        state=None,
                        logfolder=logfolder,
                        logger=logger,
                    )
                    time.sleep(get_action_delay("story"))

        time.sleep(2)
        if not _advance_story(browser):
            break
        # Let the viewer update its URL before deciding whether another
        # segment is available, otherwise the last segment can be counted
        # twice.
        time.sleep(1)

    return {
        "status": "ok",
        "reels_cnt": reels_cnt,
        "liked_cnt": liked_cnt,
    }


def watch_story(
    browser,
    elem,
    logger,
    action_type,
    simulate=False,
    like=False,
    like_percentage=100,
    max_likes=None,
    logfolder=None,
):
    """
    Load Stories, and watch it until there is no more stores
    to watch for the related element.

    Returns ``{"reels": <watched>, "liked": <story likes>}``.
    """

    # make sure we work with a lower case elem
    elem = elem.lower()

    if action_type != "tag":
        story_data = _watch_story_for_user_in_dom(
            browser,
            elem,
            logger,
            like=like,
            like_percentage=like_percentage,
            max_likes=max_likes,
            logfolder=logfolder,
        )
        result = {
            "reels": story_data.get("reels_cnt", 0),
            "liked": story_data.get("liked_cnt", 0),
            "status": "ok",
        }
        if result["reels"] == 0:
            logger.info(
                "No stories to watch (either there is none) or we have "
                "already watched everything"
            )
        else:
            logger.info(
                "Watched {} reels from user: {}".format(
                    result["reels"], elem.encode("utf-8")
                )
            )
            if result["liked"]:
                logger.info(
                    "Story likes: {} for {}".format(result["liked"], elem)
                )
        time.sleep(get_action_delay("story"))
        return result

    story_link = "https://www.instagram.com/explore/tags/{}".format(elem)

    web_address_navigator(browser, story_link)
    # wait for the page to load
    time.sleep(randint(2, 6))
    # order is important here otherwise we are not on the page of the story we want to watch
    story_data = get_story_data(
        browser,
        elem,
        action_type,
        logger,
        simulate=simulate,
        like=like,
        like_percentage=like_percentage,
        logfolder=logfolder,
    )

    status = story_data.get("status")

    if status == "rate_limited":
        logger.info(
            "Instagram rate limited story requests; backing off instead of "
            "trying the next account immediately"
        )
        return {
            "reels": 0,
            "liked": 0,
            "status": "rate_limited",
            "retry_after": story_data.get("retry_after"),
        }

    if status in {"not_ok", "not ok"}:
        raise NoSuchElementException

    result = {
        "reels": story_data.get("reels_cnt", 0),
        "liked": story_data.get("liked_cnt", 0),
        "status": "ok",
    }

    if result["reels"] == 0:
        # nothing to watch, there is no stories
        logger.info(
            "No stories to watch (either there is none) or we have already watched everything"
        )
        return result

    logger.info(
        "Watched {} reels from {}: {}".format(
            result["reels"], action_type, elem.encode("utf-8")
        )
    )
    if result["liked"]:
        logger.info(
            "Story likes: {} for {}".format(result["liked"], elem)
        )

    # get the post-story delay time to sleep
    naply = get_action_delay("story")
    time.sleep(naply)

    return result
