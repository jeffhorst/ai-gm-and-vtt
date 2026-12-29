import type { ModuleAsset } from '@aigm/domain';
type Kind = ModuleAsset['kind'];
const labels: Record<string, Kind> = {
  chapter: 'chapter',
  part: 'chapter',
  room: 'room',
  encounter: 'encounter',
  npc: 'npc',
  'stat block': 'statblock',
  statblock: 'statblock',
  treasure: 'loot',
  loot: 'loot',
  'read aloud': 'read-aloud',
  'read-aloud': 'read-aloud',
  'boxed text': 'read-aloud',
  handout: 'handout',
  development: 'notes',
  trap: 'encounter',
  creatures: 'encounter',
  tactics: 'notes',
};
function heading(line: string): { kind: Kind; title: string } | undefined {
  const clean = line.replace(/^#{1,6}\s*/, '').replace(/^\*\*(.+?)\*\*/, '$1');
  const key = /^([A-Z]{1,3}\d{1,3}[a-z]?|\d{1,3})[.):]\s+.{1,140}$/i;
  if (key.test(clean)) return { kind: 'room', title: clean };
  const label =
    /^(chapter|part|room|encounter|npc|stat ?block|treasure|loot|read[ -]aloud|boxed text|handout|development|trap|creatures|tactics)(?:\s*[:.–—-]\s*|\s+(?=\d|[A-Z]\d|one\b|two\b|three\b|four\b|five\b|six\b)|$)(.*)$/i.exec(
      clean,
    );
  if (label?.[1]) {
    const kind = labels[label[1].toLowerCase()] ?? 'notes';
    return { kind, title: kind === 'chapter' || kind === 'room' ? clean : label[2] || label[1] };
  }
  const monster = /^(.{1,85}?)\s+[\[(]?CR\s*\d+(?:\/\d+)?[\])]?\s*$/i.exec(clean);
  if (monster?.[1]) return { kind: 'statblock', title: monster[1] };
  if (line.startsWith('#')) return { kind: 'notes', title: clean };
}

export function extractText(source: string, pages: string[]): ModuleAsset[] {
  const result: ModuleAsset[] = [];
  let chapter: string | undefined;
  let room: string | undefined;
  for (const [i, page] of pages.entries()) {
    let current: ModuleAsset | undefined;
    for (const raw of page.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const h = heading(line);
      if (h || !current) {
        if (h?.kind === 'chapter') {
          chapter = h.title.slice(0, 200);
          room = undefined;
        }
        if (h?.kind === 'room') room = h.title.slice(0, 200);
        current = {
          source,
          page: i + 1,
          kind: h?.kind ?? 'notes',
          title: (h?.title || line).slice(0, 200),
          text: '',
          chapter,
          room,
        };
        result.push(current);
      }
      current.text += (current.text ? '\n' : '') + line;
    }
  }
  return result;
}

interface Fragment {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL: boolean;
}
// Respect PDF line breaks, including jumps to the opposite column on the same baseline.
export function pageText(items: Fragment[]) {
  const lines: string[] = [];
  let prev: Fragment | undefined;
  for (const item of items) {
    const [x, y] = [item.transform[4] ?? 0, item.transform[5] ?? 0];
    const gap = prev ? x - (prev.transform[4] ?? 0) - prev.width : 0;
    if (
      !prev ||
      prev.hasEOL ||
      Math.abs((prev.transform[5] ?? 0) - y) > Math.max(2, item.height * 0.45) ||
      gap > Math.max(14, item.height * 1.8) ||
      gap < -10
    )
      lines.push(item.str);
    else lines[lines.length - 1] += (gap > 1 ? ' ' : '') + item.str;
    prev = item;
  }
  return lines.join('\n');
}
