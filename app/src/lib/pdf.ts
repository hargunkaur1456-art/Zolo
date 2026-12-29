import { decode } from 'base64-arraybuffer';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { callFn, supabase } from './supabase';

const SCHEDULE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  heif: 'image/heif',
  webp: 'image/webp',
};
const MAX_SCHEDULE_MB = 10;

/** The file's type, from its MIME type or extension, or null if it isn't a PDF or image we accept. */
export function scheduleType(name: string, mime?: string | null): string | null {
  const allowed = Object.values(SCHEDULE_TYPES);
  if (mime && allowed.includes(mime.toLowerCase())) return mime.toLowerCase();
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return SCHEDULE_TYPES[ext] ?? null;
}

/**
 * Lets the student pick their class schedule (a photo or screenshot, or a PDF/image file),
 * checks it, and saves it to their private folder. Returns the file name, or null if cancelled.
 */
export async function uploadSchedule(userId: string, from: 'photos' | 'files'): Promise<string | null> {
  let file: { name: string; mime?: string | null; size?: number; base64?: string | null };
  if (from === 'photos') {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', base64: true, quality: 0.8 });
    if (res.canceled) return null;
    const a = res.assets[0];
    file = { name: a.fileName ?? `schedule-${Date.now()}.jpg`, mime: a.mimeType, size: a.fileSize, base64: a.base64 };
  } else {
    const res = await DocumentPicker.getDocumentAsync({ type: [...new Set(Object.values(SCHEDULE_TYPES))], base64: true, copyToCacheDirectory: true });
    if (res.canceled) return null;
    const a = res.assets[0];
    file = { name: a.name, mime: a.mimeType, size: a.size, base64: a.base64 };
  }

  const type = scheduleType(file.name, file.mime);
  if (!type) throw new Error('That file type isn’t supported. Upload a PDF, JPG, PNG or HEIC.');
  if (!file.base64) throw new Error("Couldn't read that file. Try picking it again.");
  const bytes = decode(file.base64);
  if (!bytes.byteLength) throw new Error('That file is empty. Try another one.');
  if ((file.size ?? bytes.byteLength) > MAX_SCHEDULE_MB * 1024 * 1024) throw new Error(`That file is over ${MAX_SCHEDULE_MB} MB. Try a smaller one or a screenshot.`);

  const safeName = file.name.replace(/[^\w.\-]+/g, '_');
  const path = `${userId}/schedule-${Date.now()}-${safeName}`;
  const { error: upErr } = await supabase.storage.from('documents').upload(path, bytes, { contentType: type });
  if (upErr) throw new Error(upErr.message);
  const { error } = await supabase.from('documents').insert({ user_id: userId, storage_path: path, file_name: file.name });
  if (error) throw new Error(error.message);
  return file.name;
}

/** Lets the student pick a course outline PDF, uploads it and extracts its due dates. Returns how many were found, or null if cancelled. */
export async function uploadCourseOutline(userId: string): Promise<number | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', base64: true, copyToCacheDirectory: true });
  if (res.canceled) return null;
  const file = res.assets[0];
  if (!file.base64) throw new Error("Couldn't read that file. Try picking it again.");
  if ((file.size ?? 0) > 15 * 1024 * 1024) throw new Error('That PDF is over 15 MB. Try a smaller file.');

  const safeName = file.name.replace(/[^\w.\-]+/g, '_');
  const path = `${userId}/${Date.now()}-${safeName}`;
  const { error: upErr } = await supabase.storage.from('documents').upload(path, decode(file.base64), { contentType: 'application/pdf' });
  if (upErr) throw new Error(upErr.message);

  const { data: doc, error } = await supabase
    .from('documents')
    .insert({ user_id: userId, storage_path: path, file_name: file.name })
    .select()
    .single();
  if (error) throw new Error(error.message);

  const out = await callFn<{ count: number }>('extract-deadlines', { documentId: doc.id });
  return out.count;
}
