# Pit Stop by High Society: homepage reskin V2

The High Society homepage rebuilt in the Pit Stop brand. It keeps every word, link and image of the reskin's homepage,
in a restructured layout. It is a static site: plain HTML, CSS and a small script, with no framework and no runtime
dependencies.

**Preview:** https://sgencms.github.io/client-highsocietydispo-reskin-v2/ (public link, not indexed by search engines)

## What is here

| Path | What it is |
|---|---|
| `dist/` | The built site. Serve this folder; it works from any sub-path. |
| `src/sections/` | One module per section (hero, locations, deals, join, staff picks, craftmanship, app, reviews, footer) |
| `src/styles/` | Tokens, base, components and one stylesheet per section |
| `src/scripts/site.js` | The page script: header, menus, store chooser, carousels, read more, age gate, motion |
| `src/content/` | The page's words, links and image records (`home.json`, `images.json`) |
| `assets/optimized/` | The web-ready images and fonts the build ships |
| `src/tools/` | The build and the page checks |

## Build

```
node src/tools/build.mjs
```

This writes `dist/` from `src/` and `assets/optimized/`, using Node only. The site script is minified at build time,
and the build stops if the minified script differs in meaning from the source.

## For the CMS

- The empty CMS slots are kept in the markup (for example `#ieb8f`, the footer's "Your Store") and take no space while
  empty.
- `{{location_shop_url}}` links are kept as written for the CMS to fill. On this static preview they open the store
  chooser instead.

## Checked

Every section fits one screen at 1440x900, 1280x720, 1024x768, 768x1024, 430x932, 390x844, 360x740 and 360x640, with
and without the web fonts. Accessibility (axe), content parity with the source page and Lighthouse are run on each
build.
