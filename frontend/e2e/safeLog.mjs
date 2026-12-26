// Failure details for shared logs: names only, never stored values or full URLs.
export function leakedFields(entries, needles) {
  const patterns = Object.entries(needles);
  return entries.flatMap(([key, value]) => {
    const where = patterns.some(([, p]) => p.test(key)) ? 'a storage key' : key;
    return patterns.filter(([, p]) => p.test(key) || p.test(value)).map(([field]) => `${field} in ${where}`);
  });
}

export const hostOnly = (url) => new URL(url).hostname;
