import { Capacitor } from '@capacitor/core';
import type { Lecture } from '../db/db';
import { fmt } from './audio/audioPrep';
import { downloadBlob } from '../components/ui';

/** שמירה/שיתוף של קובץ: בדפדפן — הורדה; באנדרואיד — חלון השיתוף של המערכת */
export async function saveFile(name: string, content: Blob | string, mime = 'text/plain;charset=utf-8') {
  const blob = typeof content === 'string' ? new Blob(['\ufeff' + content], { type: mime }) : content;
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const data = typeof content === 'string' ? content : await blobToB64(blob);
    const r = await Filesystem.writeFile({
      path: safeName(name),
      data,
      directory: Directory.Cache,
      ...(typeof content === 'string' ? { encoding: 'utf8' as never } : {}),
    });
    await Share.share({ title: name, files: [r.uri] });
    return;
  }
  const file = new File([blob], safeName(name), { type: blob.type });
  if (navigator.canShare?.({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  downloadBlob(blob, safeName(name));
}

function blobToB64(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

export function safeName(n: string) {
  return n.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120);
}

export function summaryMarkdown(l: Lecture, courseName: string) {
  const head = `<!-- ${courseName} · ${new Date(l.createdAt).toLocaleDateString('he-IL')} · ${fmt(l.durationSec)} -->\n\n`;
  return head + (l.summary ?? '');
}

/** טקסט פשוט: מוריד סימוני Markdown אבל משאיר את הנוסחאות */
export function markdownToText(md: string) {
  return md
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(^|\s)\*(.+?)\*/g, '$1$2')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function transcriptText(l: Lecture) {
  return (l.transcript ?? []).map((s) => `[${fmt(s.start)}] ${s.text}`).join('\n\n');
}
