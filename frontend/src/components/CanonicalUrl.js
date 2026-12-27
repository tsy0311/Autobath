import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { canonicalUrl } from '../utils/canonical';

// The same index.html serves every route, so these tags are added per page here.
const CanonicalUrl = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    const url = canonicalUrl(pathname);
    if (!url) return undefined;
    const link = document.createElement('link');
    link.rel = 'canonical';
    link.href = url;
    const og = document.createElement('meta');
    og.setAttribute('property', 'og:url');
    og.content = url;
    document.head.append(link, og);
    return () => {
      link.remove();
      og.remove();
    };
  }, [pathname]);

  return null;
};

export default CanonicalUrl;
