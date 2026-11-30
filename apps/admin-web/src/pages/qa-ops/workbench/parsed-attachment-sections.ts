export type ParsedAttachmentSectionKind =
  | 'page'
  | 'ocr'
  | 'image-description'
  | 'other';

export interface ParsedAttachmentSection {
  kind: ParsedAttachmentSectionKind;
  label: string;
  heading: string;
}

const HEADING_PATTERN = /^#{1,3}\s+(.+)$/gm;

function classifyHeading(heading: string): ParsedAttachmentSection | null {
  const pageMatch = heading.match(/第\s*(\d+)\s*页/);
  if (pageMatch) {
    return {
      kind: 'page',
      label: `第${pageMatch[1]}页`,
      heading,
    };
  }
  if (/^OCR/i.test(heading) || /OCR\s*文字/.test(heading)) {
    return { kind: 'ocr', label: 'OCR', heading };
  }
  if (/图片内容|图像描述|图片描述/.test(heading)) {
    return { kind: 'image-description', label: '图片描述', heading };
  }
  return null;
}

/** Extract page / OCR / description markers from parsed attachment Markdown. */
export function listParsedAttachmentSections(
  content: string,
): ParsedAttachmentSection[] {
  if (!content) return [];
  const sections: ParsedAttachmentSection[] = [];
  const seen = new Set<string>();
  for (const match of content.matchAll(HEADING_PATTERN)) {
    const heading = (match[1] ?? '').trim();
    if (!heading) continue;
    const section = classifyHeading(heading);
    if (!section) continue;
    const key = `${section.kind}:${section.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sections.push(section);
  }
  return sections;
}
