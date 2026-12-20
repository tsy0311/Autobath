import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { FaArrowLeft, FaShoppingCart, FaShare, FaStar, FaPlus, FaMinus, FaPalette, FaTruck, FaStore, FaCheck, FaInstagram, FaExclamationTriangle } from 'react-icons/fa';
import { SiShopee } from 'react-icons/si';
import { INSTAGRAM_URL, INSTAGRAM_HANDLE, isNonHalal, stockLabel } from '../constants/shop';
import { toast } from 'react-toastify';
import api from '../services/api';
import { useCart } from '../context/CartContext';
import { getImageUrl } from '../utils/imageUtils';

const variantInStock = (v) => v.is_available !== false && !(v.stock !== undefined && v.stock !== null && v.stock <= 0);

const ProductDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { addToCart } = useCart();
  const [product, setProduct] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedImage, setSelectedImage] = useState(0);
  const [selectedColor, setSelectedColor] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [activeTab, setActiveTab] = useState('description');

  const fetchProduct = useCallback(async () => {
    try {
      setLoading(true);
      const response = await api.get(`/api/products/${id}`);
      if (response.data.success) {
        setProduct(response.data.product);
        // Set default color if available
        const variants = response.data.product.colors || [];
        if (variants.length > 0) {
          setSelectedColor(variants.find(variantInStock) || null);
        }
      }
    } catch (error) {
      console.error('Error fetching product:', error);
      toast.error('Failed to load product details');
      navigate('/products');
    } finally {
      setLoading(false);
    }
  }, [id, navigate]);

  useEffect(() => {
    fetchProduct();
  }, [fetchProduct]);

  // Page title, description and Product structured data for search and link previews
  useEffect(() => {
    if (!product) return undefined;
    const prevTitle = document.title;
    document.title = `${product.name} | AUTOBATH`;
    const meta = document.querySelector('meta[name="description"]');
    const prevDesc = meta?.getAttribute('content');
    const summary = (product.description || '').replace(/\s+/g, ' ').trim().slice(0, 155);
    if (meta && summary) meta.setAttribute('content', summary);

    const ld = document.createElement('script');
    ld.type = 'application/ld+json';
    ld.id = 'product-ld';
    const image = product.images?.[0]?.image_url || product.image_url;
    ld.text = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: product.name,
      description: summary || undefined,
      brand: product.brand ? { '@type': 'Brand', name: product.brand } : undefined,
      category: product.category || undefined,
      image: image ? new URL(getImageUrl(image), window.location.origin).href : undefined,
      offers: {
        '@type': 'Offer',
        priceCurrency: 'MYR',
        price: Number(product.price).toFixed(2),
        availability: product.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
        url: window.location.href,
      },
    });
    document.head.appendChild(ld);
    return () => {
      document.title = prevTitle;
      if (meta && prevDesc) meta.setAttribute('content', prevDesc);
      ld.remove();
    };
  }, [product]);

  const soldOut = !product || product.stock <= 0 || (selectedColor && !variantInStock(selectedColor));
  const maxQty = Math.max(1, Math.min(99, selectedColor?.stock > 0 ? selectedColor.stock : product?.stock || 1));

  const handleShare = async () => {
    const shareData = { title: product.name, url: window.location.href };
    try {
      if (navigator.share) await navigator.share(shareData);
      else {
        await navigator.clipboard.writeText(window.location.href);
        toast.success('Link copied');
      }
    } catch (e) {
      // user cancelled share sheet
    }
  };

  const handleAddToCart = () => {
    if (!product) return;

    if (soldOut) return;
    for (let i = 0; i < quantity; i++) addToCart(product, selectedColor || null);
    toast.success(`${quantity} × ${product.name}${selectedColor ? ` (${selectedColor.color_name})` : ''} added to cart!`);
  };

  const handleBuyNow = () => {
    if (!product) return;

    if (soldOut) return;
    for (let i = 0; i < quantity; i++) addToCart(product, selectedColor || null);
    
    // Navigate to cart page
    navigate('/cart');
    toast.success(`${product.name}${selectedColor ? ` (${selectedColor.color_name})` : ''} added to cart! Redirecting to checkout...`);
  };

  const getCurrentImage = () => {
    if (product.images && product.images.length > 0) {
      return getImageUrl(product.images[selectedImage]?.image_url || product.image_url);
    }
    return getImageUrl(product.image_url);
  };

  const getFinalPrice = () => {
    if (!product) return 0;
    let basePrice = parseFloat(product.price);
    if (selectedColor && selectedColor.price_adjustment != null) {
      basePrice += parseFloat(selectedColor.price_adjustment);
    }
    return basePrice;
  };

  const handleQuantityChange = (change) => {
    const newQuantity = quantity + change;
    if (newQuantity >= 1 && newQuantity <= maxQty) {
      setQuantity(newQuantity);
    }
  };

  if (loading) {
    return (
      <div className="py-20">
        <div className="container">
          <div className="text-center">
            <div className="spinner-large mb-4"></div>
            <p className="text-gray-600">Loading product details...</p>
          </div>
        </div>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="py-20">
        <div className="container">
          <div className="text-center">
            <h2 className="text-2xl font-bold text-primary mb-4">Product not found</h2>
            <button className="btn" onClick={() => navigate('/products')}>
              Back to Products
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="py-8 sm:py-12 md:py-20">
      <div className="container px-4">
        {/* Back Button */}
        <button
          onClick={() => navigate('/products')}
          className="flex items-center gap-2 text-gray-600 hover:text-primary mb-6 transition-colors"
        >
          <FaArrowLeft />
          <span>Back to Products</span>
        </button>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12">
          {/* Product Images */}
          <div className="space-y-4">
            {/* Main Image */}
            <div className="aspect-square bg-gray-100 rounded-2xl overflow-hidden">
              <img
                src={getCurrentImage()}
                alt={product.name}
                className="w-full h-full object-cover"
              />
            </div>

            {/* Image Thumbnails */}
            {product.images && product.images.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-2">
                {product.images.map((image, index) => (
                  <button
                    key={image.id}
                    onClick={() => setSelectedImage(index)}
                    className={`flex-shrink-0 w-20 h-20 rounded-lg overflow-hidden border-2 transition-colors ${
                      selectedImage === index
                        ? 'border-secondary'
                        : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <img loading="lazy" decoding="async"
                      src={getImageUrl(image.image_url)}
                      alt={image.alt_text || product.name}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Product Info */}
          <div className="space-y-6">
            {/* Product Header */}
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="px-3 py-1 bg-secondary/10 text-secondary text-sm font-semibold rounded-full">
                  {product.brand}
                </span>
                <span className="px-3 py-1 bg-gray-100 text-gray-600 text-sm rounded-full">
                  {product.category}
                </span>
              </div>
              <div className="flex items-center gap-3 mb-4">
                <h1 className="text-3xl sm:text-4xl font-bold text-primary">
                  {product.name}
                </h1>
                {product.colors && product.colors.length > 0 && (
                  <span className="inline-flex items-center gap-1 bg-blue-100 text-blue-700 text-sm px-3 py-1 rounded-full font-medium">
                    <FaPalette className="text-sm" />
                    {product.colors.length} variant{product.colors.length > 1 ? 's' : ''}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 mb-4 text-sm text-gray-600">
                {product.shopee_rating && (
                  <span className="flex items-center gap-1">
                    <FaStar className="text-yellow-400" aria-hidden="true" />
                    {Number(product.shopee_rating).toFixed(1)} on Shopee
                    {product.shopee_rating_count ? ` (${product.shopee_rating_count} ratings)` : ''}
                  </span>
                )}
                {product.shopee_sold > 0 && <span>{product.shopee_sold} sold on Shopee</span>}
                {stockLabel(product.stock) && (
                  <span className={`px-2 py-0.5 rounded-full font-semibold ${stockLabel(product.stock).tone}`}>
                    {stockLabel(product.stock).text}
                  </span>
                )}
                <button onClick={handleShare} className="p-2 text-gray-400 hover:text-blue-500 transition-colors" aria-label="Share this product">
                  <FaShare />
                </button>
              </div>
            </div>

            {/* Price */}
            <div className="flex items-center gap-4">
              <span className="text-4xl font-bold text-primary">
                RM {getFinalPrice().toFixed(2)}
              </span>
              {selectedColor && selectedColor.price_adjustment !== 0 && (
                <span className="text-lg text-gray-500">
                  (Base: RM {parseFloat(product.price).toFixed(2)})
                </span>
              )}
            </div>

            {/* Color Selection */}
            {product.colors && product.colors.length > 0 && (
              <div>
                <h3 className="text-lg font-semibold text-primary mb-3 flex items-center gap-2">
                  <FaPalette className="text-secondary" />
                  Options
                </h3>
                <div className="flex flex-wrap gap-3">
                  {product.colors.map((color) => (
                    <button
                      key={color.id}
                      onClick={() => {
                        setSelectedColor(color);
                        setQuantity(1);
                      }}
                      disabled={!variantInStock(color)}
                      aria-pressed={selectedColor?.id === color.id}
                      className={`flex items-center gap-2 px-4 py-2 rounded-lg border-2 transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                        selectedColor?.id === color.id
                          ? 'border-secondary bg-secondary/10 text-secondary'
                          : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      {color.color_image_url ? (
                        <img src={getImageUrl(color.color_image_url)} alt="" className="w-8 h-8 rounded object-cover" loading="lazy" />
                      ) : color.color_code ? (
                        <div
                          className="w-4 h-4 rounded-full border border-gray-300"
                          style={{ backgroundColor: color.color_code }}
                        ></div>
                      ) : null}
                      <span className="font-medium">{color.color_name}</span>
                      {!variantInStock(color) && <span className="text-xs">(sold out)</span>}
                      {color.price_adjustment !== 0 && (
                        <span className="text-sm text-gray-500">
                          ({color.price_adjustment > 0 ? '+' : ''}RM {Number(color.price_adjustment).toFixed(2)})
                        </span>
                      )}
                      {selectedColor?.id === color.id && (
                        <FaCheck className="text-secondary" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Quantity */}
            <div>
              <h3 className="text-lg font-semibold text-primary mb-3">Quantity</h3>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2 bg-gray-50 rounded-lg p-2">
                  <button
                    onClick={() => handleQuantityChange(-1)}
                    className="w-8 h-8 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg flex items-center justify-center transition-colors"
                  >
                    <FaMinus className="text-sm" />
                  </button>
                  <span className="w-12 text-center text-lg font-bold text-primary">
                    {quantity}
                  </span>
                  <button
                    onClick={() => handleQuantityChange(1)}
                    className="w-8 h-8 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg flex items-center justify-center transition-colors"
                  >
                    <FaPlus className="text-sm" />
                  </button>
                </div>
                <span className="text-sm text-gray-600">
                  {soldOut ? 'Out of stock' : `${selectedColor?.stock > 0 ? selectedColor.stock : product.stock} available`}
                </span>
              </div>
            </div>

            {/* Action Buttons */}
            {isNonHalal(product) && (
              <p className="flex items-start gap-2 text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-3">
                <FaExclamationTriangle className="mt-0.5 shrink-0" aria-hidden="true" />
                Contains pig/boar hair bristles (non-halal).
              </p>
            )}

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                onClick={handleAddToCart}
                disabled={soldOut}
                className="flex-1 bg-secondary hover:bg-secondary-dark text-white py-4 px-6 rounded-xl font-bold text-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <FaShoppingCart />
                {soldOut ? 'Out of stock' : 'Add to Cart'}
              </button>
              <button
                onClick={handleBuyNow}
                disabled={soldOut}
                className="px-6 py-4 border-2 border-secondary text-secondary hover:bg-secondary hover:text-white rounded-xl font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Buy Now
              </button>
            </div>
            {product.shopee_url && (
              <a
                href={product.shopee_url}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full bg-[#ee4d2d] hover:opacity-90 text-white py-4 px-6 rounded-xl font-bold text-lg flex items-center justify-center gap-2"
              >
                <SiShopee /> Buy on Shopee
              </a>
            )}
            <a
              href={INSTAGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 text-sm text-gray-600 hover:text-secondary"
            >
              <FaInstagram /> See it in use on Instagram {INSTAGRAM_HANDLE}
            </a>

            {/* Delivery Info */}
            <div className="bg-gray-50 rounded-xl p-4">
              <h3 className="font-semibold text-primary mb-3">Delivery Options</h3>
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm">
                  <FaTruck className="text-green-600" />
                  <span>Free delivery for orders over RM100</span>
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <FaStore className="text-blue-600" />
                  <span>Available for pickup at our shop</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Product Details Tabs */}
        <div className="mt-12">
          <div className="border-b border-gray-200">
            <nav className="flex space-x-8">
              {['description', 'specifications'].map((tab) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`py-4 px-1 border-b-2 font-medium text-sm transition-colors ${
                    activeTab === tab
                      ? 'border-secondary text-secondary'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                </button>
              ))}
            </nav>
          </div>

          <div className="py-8">
            {activeTab === 'description' && (
              <div className="prose max-w-none">
                <p className="text-gray-700 leading-relaxed whitespace-pre-line">
                  {product.description || 'No description available for this product.'}
                </p>
              </div>
            )}

            {activeTab === 'specifications' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <h4 className="font-semibold text-primary mb-2">Product Details</h4>
                  <dl className="space-y-2">
                    <div className="flex justify-between">
                      <dt className="text-gray-600">Brand:</dt>
                      <dd className="font-medium">{product.brand}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-gray-600">Category:</dt>
                      <dd className="font-medium">{product.category}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-gray-600">Stock:</dt>
                      <dd className="font-medium">{product.stock} units</dd>
                    </div>
                    {product.shopee_title && (
                      <div className="flex justify-between gap-4">
                        <dt className="text-gray-600 shrink-0">Shopee listing:</dt>
                        <dd className="font-medium text-right">
                          <a href={product.shopee_url} target="_blank" rel="noopener noreferrer" className="underline hover:text-secondary">
                            {product.shopee_title}
                          </a>
                        </dd>
                      </div>
                    )}
                    {selectedColor && (
                      <div className="flex justify-between">
                        <dt className="text-gray-600">Selected Color:</dt>
                        <dd className="font-medium">{selectedColor.color_name}</dd>
                      </div>
                    )}
                  </dl>
                </div>
                <div>
                  <h4 className="font-semibold text-primary mb-2">Pricing</h4>
                  <dl className="space-y-2">
                    <div className="flex justify-between">
                      <dt className="text-gray-600">Base Price:</dt>
                      <dd className="font-medium">RM {parseFloat(product.price).toFixed(2)}</dd>
                    </div>
                    {selectedColor && selectedColor.price_adjustment !== 0 && (
                      <div className="flex justify-between">
                        <dt className="text-gray-600">Color Adjustment:</dt>
                        <dd className="font-medium">
                          {selectedColor.price_adjustment > 0 ? '+' : ''}RM {selectedColor.price_adjustment}
                        </dd>
                      </div>
                    )}
                    <div className="flex justify-between border-t pt-2">
                      <dt className="text-gray-600 font-semibold">Total Price:</dt>
                      <dd className="font-bold text-lg">RM {getFinalPrice().toFixed(2)}</dd>
                    </div>
                  </dl>
                </div>
              </div>
            )}

          </div>
        </div>
      </div>
    </div>
  );
};

export default ProductDetail;
