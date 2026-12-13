import { useState, useEffect } from 'react';
import manifest from '../data/eventImages.json';

// The Commons page for a bundled image, which carries its licence and author.
// The manifest records the upload URL; a thumbnail URL names the file one
// segment before its last ("…/thumb/a/ab/Name.jpg/1200px-Name.jpg").
function commonsPage(uploadUrl) {
  if (!uploadUrl) return null;
  const parts = uploadUrl.split('/');
  const name = parts.includes('thumb') ? parts[parts.length - 2] : parts[parts.length - 1];
  return name ? `https://commons.wikimedia.org/wiki/File:${name}` : null;
}

// Credit for a locally bundled image: its Commons file page when the manifest
// has it, otherwise the Wikipedia article it was taken from.
function bundledCredit(image, wiki) {
  const entry = manifest[image?.split('/').pop()];
  const href = commonsPage(entry?.source)
    ?? (wiki ? `https://en.wikipedia.org/wiki/${wiki}` : null);
  const detail = [entry?.credit, entry?.rights].filter(Boolean).join(' · ');
  return href ? { href, label: entry?.source ? 'Wikimedia Commons' : 'Wikipedia', detail } : null;
}

// Module-level cache so each event's image is resolved once per session
const resolved = new Map();

/**
 * Resolves the hero image for an event.
 *
 * 1. Prefer the locally bundled file (public/events/…, populated by
 *    `npm run fetch:images`).
 * 2. If it's missing, resolve the event's Wikipedia article lead image
 *    in the browser. Do not apply the bundled file’s credit to that image.
 * 3. If both fail, returns null and the card renders without an image.
 *
 * Returns { src, credit } — credit is { href, label }: the image's Wikimedia
 * Commons page for a bundled copy, the Wikipedia article when hotlinking, or
 * null when there is no image.
 */
export default function useEventImage(event) {
  const key = event?.id;
  const initial = () => resolved.get(key) ?? { src: event?.image ?? null, credit: null, probing: true };
  const [state, setState] = useState(initial);

  // Re-seed during render when the card switches events, otherwise the
  // previous event's image paints for a frame before the effect corrects it.
  const [lastKey, setLastKey] = useState(key);
  if (key !== lastKey) {
    setLastKey(key);
    setState(initial);
  }

  useEffect(() => {
    if (!event?.image) { setState({ src: null, credit: null, probing: false }); return; }
    if (resolved.has(event.id)) { setState(resolved.get(event.id)); return; }

    let cancelled = false;
    const settle = (s) => {
      resolved.set(event.id, s);
      if (!cancelled) setState(s);
    };

    const probe = new Image();
    probe.onload = () => settle({ src: event.image, credit: bundledCredit(event.image, event.wiki), probing: false });
    probe.onerror = async () => {
      // Without a slug there is no article to fall back to.
      if (!event.wiki) { settle({ src: null, credit: null, probing: false }); return; }
      try {
        const res = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(event.wiki)}`
        );
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        const thumb = data.thumbnail?.source;
        // Ask MediaWiki for a bigger rendition than the default summary thumb
        const src = data.originalimage?.source && thumb
          ? thumb.replace(/\/(\d+)px-/, '/1000px-')
          : thumb ?? null;
        settle({
          src,
          credit: src ? { href: `https://en.wikipedia.org/wiki/${event.wiki}`, label: 'Wikipedia' } : null,
          probing: false,
        });
      } catch {
        settle({ src: null, credit: null, probing: false });
      }
    };
    probe.src = event.image;

    return () => { cancelled = true; };
  }, [event?.id, event?.image, event?.wiki]);

  return state;
}
