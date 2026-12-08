// one key per artist name, shared by the app and the API so both merge the same names
export const nameKey = (name: string) => (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
