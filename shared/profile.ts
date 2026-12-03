export interface UserProfile {
  /** 显示昵称，空字符串时界面回退为「我的」。 */
  nickname: string;
  /** 自定义头像的 data URL；空字符串表示使用默认字母头像。 */
  avatarDataUrl: string;
}

export const defaultProfile: UserProfile = {
  nickname: "",
  avatarDataUrl: "",
};

export const maxNicknameLength = 24;
export const maxAvatarDataUrlLength = 350_000;

export function normalizeProfile(value: unknown): UserProfile {
  if (!value || typeof value !== "object") return { ...defaultProfile };
  const row = value as Record<string, unknown>;
  const nickname = typeof row.nickname === "string"
    ? row.nickname.trim().slice(0, maxNicknameLength)
    : defaultProfile.nickname;
  const avatarDataUrl = typeof row.avatarDataUrl === "string"
    && row.avatarDataUrl.startsWith("data:image/")
    && row.avatarDataUrl.length <= maxAvatarDataUrlLength
    ? row.avatarDataUrl
    : defaultProfile.avatarDataUrl;
  return { nickname, avatarDataUrl };
}

export function profileDisplayName(profile: UserProfile) {
  return profile.nickname.trim() || "我的";
}

export function profileInitial(profile: UserProfile) {
  const name = profileDisplayName(profile);
  return [...name][0]?.toUpperCase() ?? "Z";
}
