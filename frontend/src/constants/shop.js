// One place for channel links and the merchandising categories shared by the
// website, Instagram highlights and Shopee shop sections.
export const SHOPEE_SHOP_URL = 'https://shopee.com.my/autobath_my';
export const INSTAGRAM_URL = 'https://www.instagram.com/autobath_my/';
export const INSTAGRAM_HANDLE = '@autobath_my';
export const WHATSAPP_URL = 'https://wa.me/60167700033';

export const PRODUCT_CATEGORIES = [
  { name: 'Brushes, Mitts & Mops', blurb: 'Wheel, tyre, interior and detail brushes, wash mitts and mops' },
  { name: 'Microfiber Towels', blurb: 'Drying, interior and tear-off towels in several sizes' },
  { name: 'Car Care Chemicals', blurb: 'Shampoo, spray wax, sealant, glass cream and clay bar' },
  { name: 'Foam Cannons & Sprayers', blurb: 'PA foam cannons, foam bottles and sprayers' },
  { name: 'Bottles & Application Tools', blurb: 'Spray, squeeze and dispensing bottles, measuring cups' },
  { name: 'Pressure Washers', blurb: 'Pressure washers and bundles' },
  { name: 'Vacuums', blurb: 'Wet and dry vacuums' },
  { name: 'Storage & Accessories', blurb: 'Tool boxes, storage boxes and mat clips' },
];

export const isNonHalal = (product) =>
  /non[\s-]?halal|pig|boar/i.test(`${product?.name || ''} ${product?.shopee_title || ''}`);

export const stockLabel = (stock) => {
  if (stock === null || stock === undefined) return null;
  if (stock <= 0) return { text: 'Out of stock', tone: 'bg-gray-200 text-gray-700' };
  if (stock <= 5) return { text: `Only ${stock} left`, tone: 'bg-amber-100 text-amber-800' };
  return { text: 'In stock', tone: 'bg-green-100 text-green-800' };
};
