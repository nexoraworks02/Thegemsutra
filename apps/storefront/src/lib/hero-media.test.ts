import { describe, expect, it } from "vitest";
import { HERO_FILE_NAMES, HERO_LOCAL_BASE, heroMedia, heroMediaBase } from "./hero-media";

describe("heroMediaBase", () => {
  it("defaults to the local git-ignored folder", () => {
    expect(heroMediaBase({})).toBe(HERO_LOCAL_BASE);
    expect(heroMediaBase({ NEXT_PUBLIC_HERO_MEDIA_BASE: " " })).toBe(HERO_LOCAL_BASE);
  });
  it("accepts a same-origin path or an https media host, without trailing slashes", () => {
    expect(heroMediaBase({ NEXT_PUBLIC_HERO_MEDIA_BASE: "/media/hero/" })).toBe("/media/hero");
    expect(heroMediaBase({ NEXT_PUBLIC_HERO_MEDIA_BASE: "https://media.example.test/hero/" })).toBe("https://media.example.test/hero");
  });
  it("rejects http, protocol-relative, credentials and junk", () => {
    for (const v of ["http://media.example.test/hero", "//evil.example/hero", "https://u:p@media.example.test", "javascript:alert(1)", "/a b", "https://media.example.test/x?y=1"]) {
      expect(heroMediaBase({ NEXT_PUBLIC_HERO_MEDIA_BASE: v }), v).toBe(HERO_LOCAL_BASE);
    }
  });
});

describe("heroMedia", () => {
  it("maps the versioned package files with their real dimensions", () => {
    const m = heroMedia("/media/hero");
    expect(m.local).toBe(true);
    expect(m.desktop).toEqual({ video: "/media/hero/thegemsutra-hero-desktop-v2.mp4", poster: "/media/hero/hero-desktop-v2.webp", posterSmall: null, width: 1280, height: 720, startAt: 0 });
    expect(m.mobile).toMatchObject({ video: "/media/hero/thegemsutra-hero-mobile-v2.mp4", poster: "/media/hero/hero-mobile.webp", posterSmall: "/media/hero/hero-mobile-480.webp", width: 720, height: 1280 });
    expect(heroMedia("https://media.example.test/hero").local).toBe(false);
  });
  it("both v2 films open on their poster frame (no start offset)", () => {
    expect(heroMedia("/m").mobile.startAt).toBe(0);
    expect(heroMedia("/m").desktop.startAt).toBe(0);
  });
  it("lists every required file exactly once", () => {
    expect([...HERO_FILE_NAMES].sort()).toEqual(["hero-desktop-v2.webp", "hero-mobile-480.webp", "hero-mobile.webp", "thegemsutra-hero-desktop-v2.mp4", "thegemsutra-hero-mobile-v2.mp4"]);
  });
});
