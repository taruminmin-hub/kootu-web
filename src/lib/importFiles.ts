import { PDFDocument } from 'pdf-lib';
import type { FileEntry } from '../types';
import { uid } from '../store';
import { loadPageSizes } from './pdfjs';
import { baseName } from './stamp';

export const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/*';

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const isHeic = (f: File) => /\.hei[cf]$/i.test(f.name) || /image\/hei[cf]/.test(f.type);
const isImage = (f: File) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|hei[cf])$/i.test(f.name);

// A4 (pt) と余白（約1cm）
const A4 = [595.28, 841.89] as const;
const MARGIN = 28;

/** 画像を A4 の PDF にする。横長の画像は横向き A4 に置く */
async function imageToPdf(file: File): Promise<File> {
  let blob: Blob = file;
  if (isHeic(file)) {
    const heic2any = (await import('heic2any')).default;
    const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 });
    blob = Array.isArray(converted) ? converted[0] : converted;
  }
  // canvas を通すことで形式を JPEG に揃え、スマホ写真の向き（EXIF）も反映する
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const jpeg = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('画像を変換できませんでした'))), 'image/jpeg', 0.92));

  const [pw, ph] = canvas.width > canvas.height ? [A4[1], A4[0]] : A4;
  const scale = Math.min((pw - MARGIN * 2) / canvas.width, (ph - MARGIN * 2) / canvas.height, 1);
  const doc = await PDFDocument.create();
  const image = await doc.embedJpg(await jpeg.arrayBuffer());
  const w = canvas.width * scale;
  const h = canvas.height * scale;
  doc.addPage([pw, ph]).drawImage(image, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  return new File([await doc.save() as BlobPart], `${baseName(file.name)}.pdf`, { type: 'application/pdf' });
}

/** PDF・画像を読み込んで一覧に追加できる形にする。読めなかったものは errors に入る */
export async function importFiles(
  files: File[],
  autoRotateLandscape: boolean,
): Promise<{ entries: FileEntry[]; errors: string[] }> {
  const entries: FileEntry[] = [];
  const errors: string[] = [];
  for (const raw of files) {
    try {
      if (!isPdf(raw) && !isImage(raw)) {
        errors.push(`「${raw.name}」は対応していない形式です（PDF・JPEG・PNG・HEIC・WebP に対応）`);
        continue;
      }
      const file = isPdf(raw) ? raw : await imageToPdf(raw);
      const sizes = await loadPageSizes(file);
      entries.push({
        id: uid(),
        file,
        isBranch: false,
        annotations: [],
        pages: sizes.map((s, src) => ({ id: uid(), src, rot: autoRotateLandscape && s.w > s.h ? 90 : 0 })),
      });
    } catch (e) {
      const reason = e instanceof Error && e.name === 'PasswordException'
        ? 'パスワードで保護されています'
        : '破損しているか、対応していない形式です';
      errors.push(`「${raw.name}」を開けませんでした（${reason}）`);
    }
  }
  return { entries, errors };
}

/** ファイル選択ダイアログを開く */
export function pickFiles(onPick: (files: File[]) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = ACCEPT;
  input.multiple = true;
  input.onchange = () => {
    if (input.files?.length) onPick(Array.from(input.files));
  };
  input.click();
}
