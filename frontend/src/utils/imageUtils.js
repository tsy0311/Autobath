// Product photos ship with the site (public/img), so /img/... paths resolve on the same origin.
export const getImageUrl = (imageUrl) => {
  if (!imageUrl) return '';
  if (/^(https?:|data:|blob:)/.test(imageUrl)) return imageUrl;
  const base = process.env.PUBLIC_URL || '';
  return `${base}${imageUrl.startsWith('/') ? imageUrl : `/${imageUrl}`}`;
};

export const getImageUrls = (images) => {
  if (!images || !Array.isArray(images)) return [];
  return images.map((image) => ({ ...image, image_url: getImageUrl(image.image_url) }));
};
