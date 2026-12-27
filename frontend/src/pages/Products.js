import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FaShoppingCart, FaPumpSoap, FaTags, FaEye, FaTimes, FaStar, FaInstagram } from 'react-icons/fa';
import { SiShopee } from 'react-icons/si';
import { useCart } from '../context/CartContext';
import { toast } from 'react-toastify';
import api from '../services/api';
import VariantSelectionModal from '../components/VariantSelectionModal';
import { getImageUrl } from '../utils/imageUtils';
import { PRODUCT_CATEGORIES, SHOPEE_SHOP_URL, INSTAGRAM_URL, INSTAGRAM_HANDLE, stockLabel } from '../constants/shop';

const ProductIcon = FaPumpSoap;

const primaryImage = (product) => {
  if (product.images && product.images.length > 0) {
    const jpg = product.images.find((img) => img.image_url && img.image_url.toLowerCase().endsWith('.jpg'));
    return getImageUrl((jpg || product.images[0]).image_url);
  }
  return product.image_url ? getImageUrl(product.image_url) : null;
};

const priceText = (product) => {
  const base = Number(product.price);
  const adjustments = (product.colors || []).map((c) => Number(c.price_adjustment) || 0);
  const max = adjustments.length ? base + Math.max(...adjustments) : base;
  const min = adjustments.length ? base + Math.min(0, ...adjustments) : base;
  return min === max ? `RM ${min.toFixed(2)}` : `RM ${min.toFixed(2)} – ${max.toFixed(2)}`;
};

const Products = () => {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [showVariantModal, setShowVariantModal] = useState(false);
  const { addToCart } = useCart();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [searchQuery, setSearchQuery] = useState(searchParams.get('search') || '');
  const selectedCategory = searchParams.get('category') || 'All';
  const selectedBrand = searchParams.get('brand') || 'All';

  useEffect(() => {
    document.title = 'Car Detailing Products | AUTOBATH Kajang';
    (async () => {
      try {
        const response = await api.get('/api/products');
        setProducts((response.data.products || []).filter((p) => p.is_active !== false));
      } catch (err) {
        setError('Failed to load products');
        console.error('Error fetching products:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const setParam = (key, value) => {
    const params = new URLSearchParams(searchParams);
    if (!value || value === 'All') params.delete(key);
    else params.set(key, value);
    setSearchParams(params, { replace: true });
  };

  // Debounced URL update for the search box
  useEffect(() => {
    const t = setTimeout(() => {
      if ((searchParams.get('search') || '') !== searchQuery.trim()) setParam('search', searchQuery.trim());
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const categories = useMemo(() => {
    const present = new Set(products.map((p) => p.category).filter(Boolean));
    const ordered = PRODUCT_CATEGORIES.map((c) => c.name).filter((n) => present.has(n));
    const extra = [...present].filter((n) => !ordered.includes(n)).sort();
    return ['All', ...ordered, ...extra];
  }, [products]);

  const brands = useMemo(
    () => ['All', ...[...new Set(products.map((p) => p.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b))],
    [products]
  );

  const countFor = (cat) => (cat === 'All' ? products.length : products.filter((p) => p.category === cat).length);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products
      .filter((p) => selectedCategory === 'All' || p.category === selectedCategory)
      .filter((p) => selectedBrand === 'All' || p.brand === selectedBrand)
      .filter((p) => !q || [p.name, p.brand, p.category, p.shopee_title].filter(Boolean).join(' ').toLowerCase().includes(q))
      .sort((a, b) => (b.stock > 0) - (a.stock > 0) || (b.shopee_sold || 0) - (a.shopee_sold || 0));
  }, [products, selectedCategory, selectedBrand, searchQuery]);

  const handleAddToCart = (product, selectedVariant = null) => {
    addToCart(product, selectedVariant);
    const variantText = selectedVariant ? ` (${selectedVariant.color_name})` : '';
    toast.success(`${product.name}${variantText} added to cart!`);
  };

  const handleAddToCartClick = (product) => {
    if (product.colors && product.colors.length > 0) {
      setSelectedProduct(product);
      setShowVariantModal(true);
    } else {
      handleAddToCart(product);
    }
  };

  const clearFilters = () => {
    setSearchQuery('');
    setSearchParams({});
  };

  const isFiltering = searchQuery.trim().length > 0 || selectedBrand !== 'All' || selectedCategory !== 'All';

  if (loading || error) {
    return (
      <div className="py-20">
        <div className="container">
          <div className="section-title">
            <h1 className="text-3xl font-bold text-primary">Car Detailing Products</h1>
            <p className={error ? 'text-red-500' : ''} role={error ? 'alert' : 'status'}>
              {error ? 'Could not load products. Please refresh, or shop on Shopee.' : 'Loading products...'}
            </p>
            {error && (
              <a href={SHOPEE_SHOP_URL} target="_blank" rel="noopener noreferrer" className="btn inline-flex items-center gap-2 mt-4">
                <SiShopee /> Shop on Shopee
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="py-12 sm:py-16 md:py-20">
      <div className="container px-4">
        <div className="section-title">
          <h1 className="text-3xl sm:text-4xl font-bold text-primary mb-2">Car Detailing Products</h1>
          <p>Brushes, towels, foam cannons and car care chemicals we use and sell in Kajang. Order here, or buy the same items on our Shopee store.</p>
          <div className="flex flex-wrap justify-center gap-3 mt-4">
            <a
              href={SHOPEE_SHOP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#ee4d2d] text-white font-semibold hover:opacity-90"
            >
              <SiShopee /> Shopee store
            </a>
            <a
              href={INSTAGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-gray-300 text-gray-800 font-semibold hover:bg-gray-100"
            >
              <FaInstagram /> {INSTAGRAM_HANDLE}
            </a>
          </div>
        </div>

        {/* Search + brand */}
        <div className="max-w-2xl mx-auto mb-6 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <label htmlFor="product-search" className="sr-only">Search products</label>
            <input
              id="product-search"
              type="search"
              className="form-control pr-10"
              placeholder="Search brush, towel, foam cannon..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                aria-label="Clear search"
              >
                <FaTimes />
              </button>
            )}
          </div>
          <label htmlFor="brand-filter" className="sr-only">Brand</label>
          <select
            id="brand-filter"
            className="form-control sm:w-48"
            value={selectedBrand}
            onChange={(e) => setParam('brand', e.target.value)}
          >
            {brands.map((b) => (
              <option key={b} value={b}>{b === 'All' ? 'All brands' : b}</option>
            ))}
          </select>
        </div>

        {/* Category chips */}
        <div className="flex gap-2 overflow-x-auto pb-2 mb-8 sm:flex-wrap sm:justify-center sm:overflow-visible" role="tablist" aria-label="Product categories">
          {categories.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                role="tab"
                aria-selected={active}
                className={`shrink-0 px-4 py-2 rounded-full text-sm font-semibold transition-colors ${
                  active ? 'bg-secondary text-white shadow' : 'bg-gray-100 text-gray-700 hover:bg-secondary hover:text-white'
                }`}
                onClick={() => setParam('category', cat)}
              >
                {cat === 'All' ? 'All products' : cat} <span className="opacity-70">({countFor(cat)})</span>
              </button>
            );
          })}
        </div>

        {isFiltering && (
          <div className="text-center text-gray-600 mb-6" role="status">
            {filteredProducts.length} product{filteredProducts.length === 1 ? '' : 's'} found
            <button onClick={clearFilters} className="ml-3 underline hover:text-secondary">Clear filters</button>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-6">
          {filteredProducts.map((product) => {
            const imageUrl = primaryImage(product);
            const stock = stockLabel(product.stock);
            const soldOut = product.stock <= 0;
            return (
              <article
                key={product.id}
                className="card group hover:shadow-xl transition-all duration-300 flex flex-col"
              >
                <button
                  type="button"
                  className="aspect-square flex items-center justify-center bg-gray-50 overflow-hidden relative"
                  onClick={() => navigate(`/product/${product.id}`)}
                  aria-label={`View ${product.name}`}
                >
                  {imageUrl ? (
                    <img
                      loading="lazy"
                      decoding="async"
                      src={imageUrl}
                      alt={product.name}
                      className={`w-full h-full object-cover ${soldOut ? 'opacity-60' : ''}`}
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : (
                    <ProductIcon className="text-5xl text-secondary" />
                  )}
                  {stock && (
                    <span className={`absolute top-2 left-2 text-xs font-semibold px-2 py-1 rounded-full ${stock.tone}`}>
                      {stock.text}
                    </span>
                  )}
                </button>
                <div className="p-3 sm:p-5 flex flex-col flex-1">
                  <div className="flex flex-wrap items-center gap-1 mb-2 text-xs">
                    <span className="inline-flex items-center gap-1 bg-secondary/10 text-secondary px-2 py-0.5 rounded-full">
                      <FaTags /> {product.brand || 'Unbranded'}
                    </span>
                    {product.colors && product.colors.length > 0 && (
                      <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">
                        {product.colors.length} options
                      </span>
                    )}
                  </div>
                  <h2
                    className="text-sm sm:text-lg font-bold text-primary hover:text-secondary transition-colors cursor-pointer line-clamp-2 mb-1"
                    onClick={() => navigate(`/product/${product.id}`)}
                  >
                    {product.name}
                  </h2>
                  {(product.shopee_rating || product.shopee_sold > 0) && (
                    <p className="text-xs text-gray-600 mb-2 flex items-center gap-1">
                      {product.shopee_rating && (
                        <>
                          <FaStar className="text-yellow-400" aria-hidden="true" />
                          {Number(product.shopee_rating).toFixed(1)}
                          {product.shopee_rating_count ? ` (${product.shopee_rating_count})` : ''}
                          {product.shopee_sold > 0 && ' · '}
                        </>
                      )}
                      {product.shopee_sold > 0 && `${product.shopee_sold} sold on Shopee`}
                    </p>
                  )}
                  <div className="text-lg sm:text-2xl font-bold text-primary mb-3 mt-auto">{priceText(product)}</div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      className="btn flex-1 flex items-center justify-center gap-2 text-sm"
                      onClick={() => handleAddToCartClick(product)}
                      disabled={soldOut}
                    >
                      <FaShoppingCart /> {soldOut ? 'Out of stock' : 'Add to cart'}
                    </button>
                    {product.shopee_url ? (
                      <a
                        href={product.shopee_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-2 rounded-lg bg-[#ee4d2d] text-white text-sm font-semibold hover:opacity-90 flex items-center justify-center gap-2"
                        aria-label={`Buy ${product.name} on Shopee`}
                      >
                        <SiShopee /> Shopee
                      </a>
                    ) : (
                      <button
                        className="px-3 py-2 border border-secondary text-secondary hover:bg-secondary hover:text-white rounded-lg flex items-center justify-center"
                        onClick={() => navigate(`/product/${product.id}`)}
                        aria-label={`View ${product.name}`}
                      >
                        <FaEye />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {filteredProducts.length === 0 && (
          <div className="text-center py-12">
            <p className="text-gray-600 text-lg mb-4">No products match your search.</p>
            <button onClick={clearFilters} className="btn">Show all products</button>
          </div>
        )}
      </div>

      <VariantSelectionModal
        isOpen={showVariantModal}
        onClose={() => {
          setShowVariantModal(false);
          setSelectedProduct(null);
        }}
        product={selectedProduct}
        onAddToCart={handleAddToCart}
      />
    </div>
  );
};

export default Products;
