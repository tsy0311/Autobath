// Indexable routes only; keep in step with public/sitemap.xml.
const INDEXABLE = /^\/(|products|price-menu|booking|faq|contact|product\/\d+)$/;

export function canonicalUrl(pathname) {
  const path = pathname.replace(/\/+$/, '').replace(/^\/home$/, '') || '/';
  return INDEXABLE.test(path) ? `https://autobath.vercel.app${path}` : null;
}
