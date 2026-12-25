'use strict';

// Publish only a display name, never the full stored customer name.
// Non-name inputs (e.g. an email or phone number) receive a generic label.
function publicDisplayName(value) {
  if (typeof value !== 'string') return 'Customer';
  const tokens = value.trim().split(/\s+/u).filter(Boolean);
  const validName = /^\p{L}[\p{L}\p{M}'’\-]*$/u;
  if (!tokens.length || tokens.some(token => !validName.test(token))) return 'Customer';
  if (tokens.length === 1) return `${Array.from(tokens[0])[0]}.`;
  return `${tokens[0]} ${Array.from(tokens[1])[0]}.`;
}

function publicReview(review) {
  return {
    id: review.id,
    customer_name: publicDisplayName(review.customer_name),
    rating: review.rating,
    title: review.title,
    comment: review.comment,
    photos: JSON.parse(review.photos || '[]'),
    is_verified: review.is_verified,
    created_at: review.created_at,
  };
}

module.exports = { publicDisplayName, publicReview };
