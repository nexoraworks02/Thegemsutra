"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Background campaign film for the homepage hero (silent, decorative).
 *
 * - The server renders only the poster <picture>; this component adds ONE <video> after the page
 *   has loaded, with the source that matches the viewport (landscape or genuine vertical film), so
 *   the poster stays the LCP element and the other film is never downloaded.
 * - The film fades in only once it is actually playing; if autoplay is refused or the file fails,
 *   the poster simply stays.
 * - prefers-reduced-motion or Save-Data: nothing is loaded until the visitor presses Play.
 * - The first playback starts on the poster frame (startAt), so the film continues exactly from the
 *   still that was on screen; later loops restart at 0.
 * - Pause / play button for everyone (keyboard accessible); paused automatically while off-screen.
 */
type Status = "waiting" | "playing" | "paused" | "error";
interface Film {
  src: string;
  startAt: number;
}

export function HeroVideo({ desktop, mobile, query }: { desktop: Film; mobile: Film; query: string }) {
  const desktopSrc = desktop.src;
  const mobileSrc = mobile.src;
  const videoRef = useRef<HTMLVideoElement>(null);
  const userPaused = useRef(false);
  const [src, setSrc] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("waiting");
  const [visible, setVisible] = useState(false);

  const pick = () => (window.matchMedia(query).matches ? desktopSrc : mobileSrc);

  // Start (or not) once the page has loaded. If the poster itself failed (media host down), hide
  // it - the branded burgundy stage remains - and do not try the film either.
  useEffect(() => {
    const poster = videoRef.current?.parentElement?.querySelector<HTMLImageElement>("picture img");
    const posterFailed = () => {
      if (poster) poster.style.display = "none";
      setStatus("error");
    };
    if (poster && poster.complete && poster.naturalWidth === 0 && poster.currentSrc) {
      posterFailed();
      return;
    }
    poster?.addEventListener("error", posterFailed, { once: true });
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
    if (reduced || saveData) {
      userPaused.current = true;
      setStatus("paused");
      return () => poster?.removeEventListener("error", posterFailed);
    }
    let cancelled = false;
    const start = () => {
      if (cancelled || (poster && poster.style.display === "none")) return;
      setSrc(pick());
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener("load", start);
      poster?.removeEventListener("error", posterFailed);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Rotation / resize across the breakpoint: switch to the matching film (only if one is in use).
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setSrc((cur) => (cur ? pick() : cur));
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  // Whenever a source is (re)assigned: load it, start on the poster frame, then play - unless the
  // visitor paused. The film only becomes visible on "playing", i.e. after the seek.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !src) return;
    const startAt = src === mobileSrc ? mobile.startAt : desktop.startAt;
    let cancelled = false;
    setVisible(false);
    v.preload = "auto";
    v.load();
    const go = () => {
      if (cancelled || userPaused.current) return;
      v.play().catch(() => setStatus((s) => (s === "error" ? s : "paused"))); // autoplay refused: poster stays
    };
    const onMeta = () => {
      if (cancelled) return;
      if (startAt > 0 && startAt < v.duration) {
        v.addEventListener("seeked", go, { once: true });
        v.currentTime = startAt;
      } else go();
    };
    v.addEventListener("loadedmetadata", onMeta, { once: true });
    return () => {
      cancelled = true;
      v.removeEventListener("loadedmetadata", onMeta);
      v.removeEventListener("seeked", go);
    };
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save CPU and data: pause while the hero is off-screen, resume when it comes back.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !src) return;
    const io = new IntersectionObserver(([e]) => {
      if (!e) return;
      if (!e.isIntersecting) v.pause();
      else if (!userPaused.current && v.paused) v.play().catch(() => undefined);
    });
    io.observe(v);
    return () => io.disconnect();
  }, [src]);

  const toggle = () => {
    const v = videoRef.current;
    if (!v) return;
    if (status === "playing") {
      userPaused.current = true;
      v.pause();
      return;
    }
    userPaused.current = false;
    if (!src) {
      setSrc(pick()); // first play (reduced motion / Save-Data / refused autoplay)
      return;
    }
    v.play().catch(() => setStatus("paused"));
  };

  return (
    <>
      <video
        ref={videoRef}
        src={src ?? undefined}
        muted
        loop
        playsInline
        preload="none"
        disablePictureInPicture
        disableRemotePlayback
        aria-hidden="true"
        tabIndex={-1}
        onPlaying={() => {
          setStatus("playing");
          setVisible(true);
        }}
        onPause={() => setStatus((s) => (s === "error" ? s : "paused"))}
        onError={() => {
          if (!src) return;
          setStatus("error");
          setVisible(false);
        }}
        className={`hero-media hero-video ${visible ? "is-visible" : ""}`}
      />
      {status !== "error" && status !== "waiting" && (
        <button type="button" onClick={toggle} className="hero-toggle" aria-label={status === "playing" ? "Pause background video" : "Play background video"}>
          {status === "playing" ? (
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden fill="currentColor">
              <rect x="2.5" y="2" width="3" height="10" rx="0.5" />
              <rect x="8.5" y="2" width="3" height="10" rx="0.5" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden fill="currentColor">
              <path d="M3.5 2.2v9.6a.5.5 0 0 0 .76.43l7.7-4.8a.5.5 0 0 0 0-.86l-7.7-4.8a.5.5 0 0 0-.76.43Z" />
            </svg>
          )}
        </button>
      )}
    </>
  );
}
