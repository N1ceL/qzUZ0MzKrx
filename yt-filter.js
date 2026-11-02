// ==UserScript==
// @name         YouTube Low-Quality Videos/Shorts Filter + Ads Sign Remover
// @namespace    http://tampermonkey.net/
// @version      3.0.3
// @description  Filters out low-view videos, streams and shorts from recommendations + removes ads sign
// @author       NiceL
// @match        *://*.youtube.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @updateURL    https://raw.githubusercontent.com/N1ceL/qzUZ0MzKrx/refs/heads/main/yt-filter.js
// @downloadURL  https://raw.githubusercontent.com/N1ceL/qzUZ0MzKrx/refs/heads/main/yt-filter.js
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function ()
{
    'use strict';

    //------------------------------------------------------------------------------------------------------
    // Configuration
    //------------------------------------------------------------------------------------------------------

    const Config =
    {
        // !!! YOU CAN EDIT SETTINGS HERE !!!
        EnableVideosFilter: true,   // hides low-view videos and streams on the home page and next to a video
        EnableShortsFilter: true,   // skips low-like shorts (but never the one you opened yourself)
        EnableAdsSignRemover: true, // hides the "Includes paid promotion" sign on video previews

        // YouTube writes numbers below 1000 in full and shortens bigger ones ("1.2K", "1,2 тыс."),
        // so these limits work up to 1000 (a bigger value works like 1000)
        MinVideoViews: 1000,
        MinLiveViewers: 30,
        MinShortsLikes: 100,

        Debug: true,
    };

    //------------------------------------------------------------------------------------------------------
    // Logger
    //------------------------------------------------------------------------------------------------------

    function Log(Category, Message)
    {
        if (!Config.Debug)
        {
            return;
        }

        console.log("[YT_Filter | " + Category + "] " + Message);
    }

    //------------------------------------------------------------------------------------------------------
    // Text Analyzer
    //------------------------------------------------------------------------------------------------------

    // Reads a YouTube counter in any language: "714", "Зрителей: 71", "380 watching", "1.2K", "47 тыс.",
    // "1万", "1,234". Numbers below 1000 are always written in full, bigger ones are digit-grouped or
    // shortened, so for them it returns Infinity ("1000 or more").
    // Returns null if there is no number or it can't be read (non-latin digits).
    // IsBareNumber: the text is only a number with its multiplier ("43 тыс."), without words like "views"
    function ParseCount(Text, IsBareNumber)
    {
        // RTL languages can have invisible direction marks around numbers
        Text = Text.replace(/\p{Cf}/gu, "");

        var Match = /\p{Nd}+(?:[.,'\u2019\u066B\u066C\s]\p{Nd}+)*/u.exec(Text);
        if (!Match)
        {
            return null;
        }

        var NumberText = Match[0];
        var Before = Text.slice(0, Match.index);
        var After = Text.slice(Match.index + NumberText.length);

        // "1,234", "1 234", "1.2K", "12345"
        var IsGrouped = /[^\p{Nd}]/u.test(NumberText) || NumberText.length > 3;

        // a bare number has no other words, so a letter after any space is its multiplier
        if (IsBareNumber)
        {
            Before = Before.trim();
            After = After.trim();
        }

        // a multiplier word right next to the number or behind a no-break space: "47K", "47 тыс.", "1万", "elfu 47"
        // (YouTube never puts a normal space there, it's only used before words like "watching")
        var IsShortened = /^[\u00A0\u202F]?\p{L}/u.test(After) || /\p{L}[\u00A0\u202F]?$/u.test(Before);

        if (IsGrouped || IsShortened)
        {
            return Infinity;
        }

        return /^[0-9]+$/.test(NumberText) ? parseInt(NumberText, 10) : null;
    }

    //------------------------------------------------------------------------------------------------------
    // Videos Filter
    //------------------------------------------------------------------------------------------------------

    var HiddenAttribute = "yt-filter-hidden";

    function GetRecommendedVideos()
    {
        if (!Config.EnableVideosFilter)
        {
            return [];
        }

        if (location.pathname === "/")
        {
            return document.querySelectorAll("ytd-browse[page-subtype='home'] yt-lockup-view-model");
        }

        if (location.pathname === "/watch")
        {
            return document.querySelectorAll("ytd-watch-next-secondary-results-renderer yt-lockup-view-model");
        }

        return [];
    }

    function HasPlayIcon(Part)
    {
        var Icon = Part.previousElementSibling;
        return Icon !== null && Icon.matches(".ytContentMetadataViewModelLeadingIcon, .yt-content-metadata-view-model__leading-icon");
    }

    // returns the views (or live viewers) part of a video, e.g. "208 млн", "Зрителей: 71", or null
    // the parts are recognized by their marks, not by position, because pages arrange them differently:
    // "channel / views • time" next to a video, "channel • views • time" on the home page, "views • time" on a channel
    // (the title isn't used, so it doesn't matter what extensions like DeArrow do with it)
    function GetViewsPart(Video, IsLive)
    {
        var Parts = Video.querySelectorAll(".ytContentMetadataViewModelMetadataText, .yt-content-metadata-view-model__metadata-text");

        // the views are marked with a "play" icon
        for (var i = 0; i < Parts.length; i++)
        {
            if (HasPlayIcon(Parts[i]))
            {
                return Parts[i];
            }
        }

        // otherwise the views are the first part with an accessibility label ("208 миллионов просмотров"),
        // a channel name doesn't have it, and a video has one more labeled part after the views - the upload time
        var LabeledParts = [];
        for (var j = 0; j < Parts.length; j++)
        {
            if (Parts[j].hasAttribute("aria-label"))
            {
                LabeledParts.push(Parts[j]);
            }
        }

        if (LabeledParts.length < (IsLive ? 1 : 2))
        {
            return null;
        }

        return LabeledParts[0];
    }

    // returns a description of why the video is low quality, or null if it's fine
    function GetLowQualityReason(Video)
    {
        // playlists and mixes don't have views
        if (Video.querySelector("yt-collections-stack"))
        {
            return null;
        }

        var IsLive = Video.querySelector(".ytBadgeShapeThumbnailLive, .yt-badge-shape--thumbnail-live") !== null;

        var ViewsPart = GetViewsPart(Video, IsLive);
        if (!ViewsPart)
        {
            return null;
        }

        // nothing is hidden when the number can't be read ("No views" is shown as "0" anyway),
        // the views with a "play" icon are a bare number ("43 тыс.")
        var ViewsText = ViewsPart.textContent.trim();
        var Views = ParseCount(ViewsText, HasPlayIcon(ViewsPart));
        if (Views === null || Views >= (IsLive ? Config.MinLiveViewers : Config.MinVideoViews))
        {
            return null;
        }

        return (IsLive ? "viewers" : "views") + ": \"" + ViewsText + "\"";
    }

    function RunVideosFilter()
    {
        var CheckedVideos = new Set();

        var Videos = GetRecommendedVideos();
        for (var i = 0; i < Videos.length; i++)
        {
            var Video = Videos[i];
            CheckedVideos.add(Video);

            // on the home page the whole grid cell is hidden, next to a video - the video itself
            // (hidden, not removed: removing breaks YouTube's rendering and other extensions)
            var Card = Video.closest("ytd-rich-item-renderer") || Video;

            var Reason = GetLowQualityReason(Video);
            if (Reason && !Card.hasAttribute(HiddenAttribute))
            {
                Card.setAttribute(HiddenAttribute, "");

                var Title = Video.querySelector("h3[title]");
                Log("Low Quality Video", Reason + (Title ? ", title: \"" + Title.title + "\"" : ""));
            }
            else if (!Reason && Card.hasAttribute(HiddenAttribute))
            {
                Card.removeAttribute(HiddenAttribute);
            }
        }

        // YouTube reuses cards for other videos, so a hidden card that isn't low quality anymore is shown again
        // (cards of currently hidden pages, like the home page while watching a video, are checked here too)
        var HiddenCards = document.querySelectorAll("[" + HiddenAttribute + "]");
        for (var j = 0; j < HiddenCards.length; j++)
        {
            var HiddenCard = HiddenCards[j];
            var HiddenVideo = HiddenCard.matches("yt-lockup-view-model") ? HiddenCard : HiddenCard.querySelector("yt-lockup-view-model");
            if (!HiddenVideo || (!CheckedVideos.has(HiddenVideo) && !GetLowQualityReason(HiddenVideo)))
            {
                HiddenCard.removeAttribute(HiddenAttribute);
            }
        }
    }

    //------------------------------------------------------------------------------------------------------
    // Shorts Filter
    //------------------------------------------------------------------------------------------------------

    var CheckedShorts = new Set(); // every short is checked only once, so you can go back to a skipped one
    var RecentLikes = [];          // likes texts seen on the last shorts: [{ Id, Texts }]
    var WasOnShorts = false;

    function GetShortId()
    {
        var Match = /^\/shorts\/([\w-]+)/.exec(location.pathname);
        return Match ? Match[1] : null;
    }

    // the like button that is on the screen: YouTube keeps hidden overlays with outdated likes,
    // e.g. when an ad short is shown, the normal overlay is hidden and the ad gets its own one
    function GetShortLikesText()
    {
        var LikeButtons = document.querySelectorAll("ytd-shorts like-button-view-model");
        for (var i = 0; i < LikeButtons.length; i++)
        {
            var Rect = LikeButtons[i].getBoundingClientRect();
            if (Rect.width > 0 && Rect.height > 0 && Rect.bottom > 0 && Rect.top < window.innerHeight)
            {
                return LikeButtons[i].textContent.trim();
            }
        }

        return null;
    }

    function SkipToNextShort()
    {
        var NextButton = document.querySelector("ytd-shorts #navigation-button-down button");
        if (NextButton)
        {
            NextButton.click();
        }
    }

    function RunShortsFilter()
    {
        if (!Config.EnableShortsFilter)
        {
            return;
        }

        var Id = GetShortId();
        if (!Id)
        {
            WasOnShorts = false;
            return;
        }

        // the first short is the one you opened yourself
        if (!WasOnShorts)
        {
            WasOnShorts = true;
            CheckedShorts.add(Id);
        }

        var LikesText = GetShortLikesText();
        if (!LikesText)
        {
            return;
        }

        // after switching shorts YouTube keeps showing the likes of a previous short until the new ones are loaded
        // (sometimes for seconds), so the likes are trusted only if they differ from the ones seen on the last shorts
        // (if two shorts really have the same likes, the second one just isn't checked)
        var IsOutdated = false;
        var Current = null;
        for (var i = 0; i < RecentLikes.length; i++)
        {
            if (RecentLikes[i].Id === Id)
            {
                Current = RecentLikes[i];
            }
            else if (RecentLikes[i].Texts.has(LikesText))
            {
                IsOutdated = true;
            }
        }

        if (!Current)
        {
            Current = { Id: Id, Texts: new Set() };
            RecentLikes.push(Current);
            if (RecentLikes.length > 5)
            {
                RecentLikes.shift();
            }
        }

        Current.Texts.add(LikesText);

        if (CheckedShorts.has(Id) || IsOutdated)
        {
            return;
        }

        CheckedShorts.add(Id);

        var Likes = ParseCount(LikesText, true); // the like button shows a bare number: "15", "1,2 тыс."
        if (Likes !== null && Likes < Config.MinShortsLikes)
        {
            Log("Low Quality Short", "likes: \"" + LikesText + "\", id: " + Id);
            SkipToNextShort();
        }
    }

    //------------------------------------------------------------------------------------------------------
    // Styles (+ Ads Sign Remover, if you are tired of clicking on this sign million times instead of a video)
    //------------------------------------------------------------------------------------------------------

    var StylesInjected = false;

    function InjectStyles()
    {
        // the script starts so early that the page can be still empty
        var Parent = document.head || document.documentElement;
        if (StylesInjected || !Parent)
        {
            return;
        }

        var Css = "[" + HiddenAttribute + "] { display: none !important; }";

        // the "Includes paid promotion" sign of a video preview, YouTube puts it in the top-left or bottom-left corner
        if (Config.EnableAdsSignRemover)
        {
            Css += " .ytInlinePlayerControlsTopLeftControls, .ytInlinePlayerControlsBottomLeftControls { display: none !important; }";
        }

        var Style = document.createElement("style");
        Style.textContent = Css;
        Parent.appendChild(Style);

        StylesInjected = true;
    }

    //------------------------------------------------------------------------------------------------------
    // Main
    //------------------------------------------------------------------------------------------------------

    var ScanScheduled = false;

    // filters run right before the next frame is drawn, so filtered videos don't even flash on the screen
    function ScheduleScan()
    {
        if (ScanScheduled)
        {
            return;
        }

        ScanScheduled = true;
        requestAnimationFrame(function ()
        {
            ScanScheduled = false;
            InjectStyles();
            RunVideosFilter();
            RunShortsFilter();
        });
    }

    new MutationObserver(ScheduleScan).observe(document, { childList: true, subtree: true, characterData: true });
    document.addEventListener("yt-navigate-finish", ScheduleScan);
    ScheduleScan();
})();
