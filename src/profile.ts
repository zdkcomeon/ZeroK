import {
  defaultProfile, maxAvatarDataUrlLength, maxNicknameLength, normalizeProfile, profileDisplayName, profileInitial,
  type UserProfile,
} from "../shared/profile";
import { get, post } from "./api";

export type { UserProfile };
export { maxNicknameLength, profileDisplayName, profileInitial };

export const profileStorageKey = "zerok.profile";

type ProfileListener = (profile: UserProfile) => void;
const listeners = new Set<ProfileListener>();

export function readProfileCache(): UserProfile {
  try {
    const raw = localStorage.getItem(profileStorageKey);
    if (raw) return normalizeProfile(JSON.parse(raw));
  } catch {
    // Fall through to defaults.
  }
  return { ...defaultProfile };
}

export function writeProfileCache(profile: UserProfile) {
  try {
    localStorage.setItem(profileStorageKey, JSON.stringify(profile));
  } catch {
    // Keep the in-memory choice for this session.
  }
}

export function subscribeProfile(listener: ProfileListener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notifyProfile(profile: UserProfile) {
  for (const listener of listeners) listener(profile);
}

export async function loadProfileFromServer(): Promise<UserProfile> {
  const local = readProfileCache();
  const remote = normalizeProfile(await get<UserProfile>("/profile"));
  const remoteEmpty = !remote.nickname && !remote.avatarDataUrl;
  const localHasCustom = Boolean(local.nickname || local.avatarDataUrl);
  const next = remoteEmpty && localHasCustom ? local : remote;
  writeProfileCache(next);
  notifyProfile(next);
  if (remoteEmpty && localHasCustom) await post("/profile", next, "PUT");
  return next;
}

export async function updateProfile(patch: Partial<UserProfile>): Promise<UserProfile> {
  const next = normalizeProfile({ ...readProfileCache(), ...patch });
  writeProfileCache(next);
  notifyProfile(next);
  await post("/profile", next, "PUT");
  return next;
}

export async function compressAvatarFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("请选择图片文件作为头像。");
  const bitmap = await createImageBitmap(file);
  const size = 160;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前环境无法处理头像图片。");
  const scale = Math.max(size / bitmap.width, size / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  context.clearRect(0, 0, size, size);
  context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
  bitmap.close();
  let quality = 0.86;
  let dataUrl = canvas.toDataURL("image/jpeg", quality);
  while (dataUrl.length > maxAvatarDataUrlLength && quality > 0.45) {
    quality -= 0.08;
    dataUrl = canvas.toDataURL("image/jpeg", quality);
  }
  if (dataUrl.length > maxAvatarDataUrlLength) throw new Error("头像太大，请换一张更小的图片。");
  return dataUrl;
}
