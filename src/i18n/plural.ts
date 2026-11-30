/** Ukrainian plural: `forms` for 1, 2-4, 5+ (21 -> 1, 12 -> 5+). */
export function pluralUk(n: number, forms: readonly [string, string, string]): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1]
  return forms[2]
}

/** English plural: `one` for 1, else `many`. */
export function pluralEn(n: number, one: string, many: string): string {
  return n === 1 ? one : many
}
