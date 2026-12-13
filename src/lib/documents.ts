import { jsPDF } from 'jspdf';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { DocumentChunk } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export async function extractTextFromFile(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
    const buffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
    const pages: string[] = [];
    const maxPages = Math.min(pdf.numPages, 60);
    for (let i = 1; i <= maxPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const strings = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .filter(Boolean);
      pages.push(strings.join(' '));
    }
    return pages.join('\n\n').trim();
  }

  return (await file.text()).trim();
}

export function chunkText(text: string, maxChars = 1200, overlap = 160): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const chunks: string[] = [];
  let start = 0;
  while (start < cleaned.length && chunks.length < 40) {
    let end = Math.min(start + maxChars, cleaned.length);
    if (end < cleaned.length) {
      const lastBreak = Math.max(
        cleaned.lastIndexOf('\n', end),
        cleaned.lastIndexOf('. ', end),
      );
      if (lastBreak > start + maxChars * 0.5) {
        end = lastBreak + 1;
      }
    }
    const piece = cleaned.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= cleaned.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function rankChunksByEmbedding(
  queryEmbedding: number[],
  chunks: Array<DocumentChunk & { fileName: string }>,
  topK = 4,
): Array<{ fileName: string; text: string; score: number }> {
  return chunks
    .map((chunk) => ({
      fileName: chunk.fileName,
      text: chunk.text,
      score: cosineSimilarity(queryEmbedding, chunk.embedding),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

export function exportConversationAsText(
  title: string,
  items: Array<{ sender: string; content: string; time?: string }>,
) {
  const lines = [
    `ChatSphere AI Export — ${title}`,
    `Exported on ${new Date().toLocaleString()}`,
    '------------------------------------------------------------',
    '',
    ...items.flatMap((m) => [
      `[${m.sender}]${m.time ? ` (${m.time})` : ''}:`,
      m.content,
      '',
    ]),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${title.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 50) || 'conversation'}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportConversationAsPdf(
  title: string,
  items: Array<{ sender: string; content: string; time?: string }>,
) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 44;
  const maxWidth = doc.internal.pageSize.getWidth() - margin * 2;
  let y = 52;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(`ChatSphere AI — ${title}`, margin, y);
  y += 18;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(`Exported ${new Date().toLocaleString()}`, margin, y);
  y += 22;

  for (const item of items) {
    if (y > doc.internal.pageSize.getHeight() - 80) {
      doc.addPage();
      y = 52;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(37, 99, 235);
    doc.text(`${item.sender}${item.time ? ` · ${item.time}` : ''}`, margin, y);
    y += 14;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);
    const wrapped = doc.splitTextToSize(item.content, maxWidth) as string[];
    for (const line of wrapped) {
      if (y > doc.internal.pageSize.getHeight() - 50) {
        doc.addPage();
        y = 52;
      }
      doc.text(line, margin, y);
      y += 13;
    }
    y += 10;
  }

  doc.save(`${title.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 50) || 'conversation'}.pdf`);
}
