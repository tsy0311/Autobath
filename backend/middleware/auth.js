const jwt = require('jsonwebtoken');

// Secret key for JWT (should be in environment variable in production)
const crypto = require('crypto');
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  // No hardcoded fallback: a random per-process secret means forged tokens are impossible.
  // Set JWT_SECRET in the environment so admin sessions survive restarts.
  JWT_SECRET = crypto.randomBytes(48).toString('hex');
  console.warn('WARNING: JWT_SECRET is not set. Using a random secret; admin sessions reset on every restart.');
}

// Middleware to verify JWT token
const authenticateToken = (req, res, next) => {
  // Get token from cookie or Authorization header
  const token = req.cookies?.authToken || req.headers.authorization?.split(' ')[1];

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Access denied. No token provided.'
    });
  }

  try {
    // Verify token
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(403).json({
      success: false,
      message: 'Invalid or expired token.'
    });
  }
};

// Middleware to check if user is admin
const requireAdmin = (req, res, next) => {
  if (!req.user || !req.user.isAdmin) {
    return res.status(403).json({
      success: false,
      message: 'Access denied. Admin privileges required.'
    });
  }
  next();
};

// Default-deny guard for a router: only the listed [METHOD, regex] pairs are public,
// everything else needs a valid admin token. Regexes match the path under the mount point.
const guard = (publicRules = []) => (req, res, next) => {
  if (req.method === 'OPTIONS') return next();
  const isPublic = publicRules.some(([m, re]) => m === req.method && re.test(req.path));
  if (isPublic) return next();
  return authenticateToken(req, res, (err) => (err ? next(err) : requireAdmin(req, res, next)));
};

module.exports = {
  guard,
  authenticateToken,
  requireAdmin,
  JWT_SECRET
};

