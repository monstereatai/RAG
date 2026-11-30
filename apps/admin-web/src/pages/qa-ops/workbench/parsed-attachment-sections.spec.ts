import { describe, expect, it } from 'vitest';
import { listParsedAttachmentSections } from './parsed-attachment-sections';

describe('listParsedAttachmentSections', () => {
  it('extracts page markers, OCR, and image description headings', () => {
    const content = [
      '# 图片附件：scan.png',
      '## 第 1 页',
      '正文 A',
      '## 第 2 页',
      '正文 B',
      '## OCR 文字',
      '识别结果',
      '## 图片内容',
      '一张流程图',
    ].join('\n');

    expect(listParsedAttachmentSections(content)).toEqual([
      { kind: 'page', label: '第1页', heading: '第 1 页' },
      { kind: 'page', label: '第2页', heading: '第 2 页' },
      { kind: 'ocr', label: 'OCR', heading: 'OCR 文字' },
      { kind: 'image-description', label: '图片描述', heading: '图片内容' },
    ]);
  });

  it('ignores unrelated headings and empty content', () => {
    expect(listParsedAttachmentSections('')).toEqual([]);
    expect(
      listParsedAttachmentSections('# 摘要\n普通段落\n## 结论'),
    ).toEqual([]);
  });
});
