// Load environment variables from .env file if it exists (for local development)
if (require('fs').existsSync('.env')) {
  require('dotenv').config();
}
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bodyParser = require('body-parser');
const cookieParser = require('cookie-parser');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { authenticateToken, requireAdmin, guard } = require('./middleware/auth');

// Import routes
const authRoutes = require('./routes/auth');
const contactRoutes = require('./routes/contact');
const { router: productRoutes } = require('./routes/products');
const orderRoutes = require('./routes/orders');
const bookingRoutes = require('./routes/bookings');
const serviceRoutes = require('./routes/services');
const servicePackageRoutes = require('./routes/servicePackages');
const customerRoutes = require('./routes/customers');
const reviewRoutes = require('./routes/reviews');
const productBundleRoutes = require('./routes/productBundles');
const paymentRoutes = require('./routes/payments');
// const migrateRoutes = require('./routes/migrate'); // Removed - file doesn't exist

// Import database
const { initDatabase } = require('./database/init');
const { verifyEmailTransport } = require('./services/emailService');

// Import fix script
const { exec } = require('child_process');

const app = express();
const PORT = process.env.PORT || 5001;

// Increase header size limit to handle large headers
// This helps prevent "Request Header Fields Too Large" errors
app.use((req, res, next) => {
  // Allow larger headers by setting appropriate limits
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

// Trust proxy for accurate IP detection (important for rate limiting)
app.set('trust proxy', 1);

// Security middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      connectSrc: ["'self'", 'https://api.stripe.com'],
      frameAncestors: ["'none'"],
    },
  },
}));

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please try again later.' }
});
const strictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many attempts, please try again later.' }
});
app.use('/api', apiLimiter);
app.use('/api/auth/login', strictLimiter);
app.use('/api/auth/init-admin', strictLimiter);
app.use('/api/auth/change-password', strictLimiter);
app.use('/api/contact/submit', strictLimiter);
app.use('/api/upload', strictLimiter);

// CORS configuration
const allowedOrigins = [
  process.env.FRONTEND_URL || 'http://localhost:3000',
  'https://autobath.co',
  'https://www.autobath.co',
  'https://autobath-frontend-arbl.onrender.com',
  'https://autobath-website.onrender.com',
  'http://localhost:3000'
];

app.use(cors({
  origin: function (origin, callback) {
    // Allow requests with no origin (like mobile apps or curl requests)
    if (!origin) return callback(null, true);
    
    if (allowedOrigins.indexOf(origin) !== -1) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true
}));

// Stripe needs the raw body to verify its signature, so it must be parsed before JSON
app.use('/api/payments/webhook/stripe', express.raw({ type: 'application/json' }));

// Body parsing middleware
app.use(bodyParser.json({ limit: '1mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// Static serving for uploaded files with CORS
const uploadsDir = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}, express.static(uploadsDir));

// Serve static files from img directory
const imgDir = path.join(__dirname, 'img');
app.use('/img', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}, express.static(imgDir));

// Simple local upload handling (single image)
const ALLOWED_IMAGES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadsDir);
  },
  filename: function (req, file, cb) {
    // Extension comes from the checked MIME type, never from the user's file name
    const uniqueSuffix = Date.now() + '-' + require('crypto').randomBytes(8).toString('hex');
    cb(null, uniqueSuffix + ALLOWED_IMAGES[file.mimetype]);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_IMAGES[file.mimetype]) return cb(null, true);
    const e = new Error('Only JPG, PNG, WEBP or GIF images are allowed'); e.status = 400; cb(e);
  }
});

app.post('/api/upload', upload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }
  const publicUrl = `/uploads/${req.file.filename}`;
  const absoluteUrl = `${req.protocol}://${req.get('host')}${publicUrl}`;
  res.json({ success: true, url: absoluteUrl, path: publicUrl });
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/contact', guard([['POST', /^\/submit$/]]), contactRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', guard([['POST', /^\/$/]]), orderRoutes);
app.use('/api/bookings', guard([
  ['GET', /^\/customer\/[^/]+$/],
  ['GET', /^\/availability$/],
  ['GET', /^\/quick\/[^/]+$/],
  ['POST', /^\/$/],
  ['POST', /^\/quick$/]
]), bookingRoutes);
app.use('/api/services', guard([['GET', /.*/], ['POST', /^\/calculate-price$/]]), serviceRoutes);
app.use('/api/service-packages', guard([['GET', /.*/], ['POST', /^\/[^/]+\/calculate-price$/]]), servicePackageRoutes);
app.use('/api/customers', guard([]), customerRoutes);
app.use('/api/reviews', guard([['GET', /^\/service\/[^/]+$/], ['POST', /^\/$/]]), reviewRoutes);
app.use('/api/product-bundles', guard([['GET', /.*/]]), productBundleRoutes);
app.use('/api/payments', guard([
  ['GET', /^\/methods$/],
  ['POST', /^\/(create-intent|confirm|validate|tng\/create|tng\/verify|bank-transfer\/create|billplz\/callback|webhook\/stripe)$/]
]), paymentRoutes);
// app.use('/api/migrate', migrateRoutes); // Removed - route doesn't exist

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    message: 'AUTOBATH API is running',
    timestamp: new Date().toISOString()
  });
});

// Root health check for platform probes (e.g., Render default /health)
app.get('/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    message: 'AUTOBATH API is healthy',
    timestamp: new Date().toISOString()
  });
});

// Email verification endpoint (available in all environments)
app.get('/api/_email/verify', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await verifyEmailTransport();
    res.json({ 
      success: result.ok, 
      ...result, 
      user: process.env.EMAIL_USER || '',
      hasCredentials: !!(process.env.EMAIL_USER && process.env.EMAIL_PASS)
    });
  } catch (e) {
    res.status(500).json({ 
      success: false, 
      error: e.message || String(e),
      hasCredentials: !!(process.env.EMAIL_USER && process.env.EMAIL_PASS)
    });
  }
});

// Email test endpoint
app.post('/api/_email/test', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { sendEmail } = require('./services/emailService');
    
    const result = await sendEmail({
      to: 'autobath36@gmail.com',
      subject: 'Test Email from AUTOBATH Backend',
      template: 'contact',
      data: {
        name: 'Test User',
        email: 'test@example.com',
        message: 'This is a test email to verify email functionality.'
      }
    });
    
    res.json({ success: true, messageId: result.messageId });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      error: error.message,
      hasCredentials: !!(process.env.EMAIL_USER && process.env.EMAIL_PASS)
    });
  }
});

// Admin endpoint to fix live website (complete sync with localhost data)
app.post('/api/admin/fix-live-website', authenticateToken, requireAdmin, (req, res) => {
  console.log('🔧 Admin requested complete live website sync...');
  
  exec('node database/sync-live-with-localhost-complete.js', { cwd: __dirname }, (error, stdout, stderr) => {
    if (error) {
      console.error('Error running fix script:', error);
      return res.status(500).json({ 
        success: false, 
        error: error.message,
        stderr: stderr
      });
    }
    
    console.log('Fix script output:', stdout);
    if (stderr) {
      console.error('Fix script stderr:', stderr);
    }
    
    res.json({ 
      success: true, 
      message: 'Complete live website sync completed successfully',
      output: stdout
    });
  });
});

// Serve static files from React build in production
if (process.env.NODE_ENV === 'production') {
  // Serve static files from the React app build directory
  app.use(express.static(path.join(__dirname, '../frontend/build')));
  
  // Handle React routing - return the main index.html file for any non-API routes
  app.get('*', (req, res, next) => {
    // Skip API routes
    if (req.path.startsWith('/api/')) {
      return next();
    }
    // For all other routes, serve the React app
    res.sendFile(path.join(__dirname, '../frontend/build', 'index.html'));
  });
}

// Error handling middleware
app.use((err, req, res, next) => {
  // Client mistakes (bad JSON, rejected upload, oversized body) are 4xx, not server errors
  const status = err instanceof multer.MulterError ? 400 : (err.status || err.statusCode || 500);
  if (status >= 500) console.error(err.stack);
  if (status < 500) {
    return res.status(status).json({ success: false, error: 'Bad request', message: status === 413 ? 'Request too large' : err.message });
  }
  res.status(500).json({ 
    error: 'Something went wrong!',
    message: process.env.NODE_ENV === 'development' ? err.message : 'Internal server error'
  });
});

// 404 handler
// Catch-all route for non-production environments only
if (process.env.NODE_ENV !== 'production') {
  app.use('*', (req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });
}

// Initialize database and start server
console.log('🚀 Starting AUTOBATH Backend...');
console.log('📋 Environment variables check:');
console.log('- NODE_ENV:', process.env.NODE_ENV || 'not set');
console.log('- PORT:', process.env.PORT || 'not set');
console.log('- FRONTEND_URL:', process.env.FRONTEND_URL || 'not set');
console.log('- EMAIL_USER set:', !!process.env.EMAIL_USER);

initDatabase()
  .then(() => {
    console.log('✅ Database initialized successfully');
    app.listen(PORT, async () => {
      console.log(`🚗 AUTOBATH Backend running on port ${PORT}`);
      console.log(`🌐 Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`🔗 Frontend URL: ${process.env.FRONTEND_URL || 'not set'}`);
      // Attempt to verify email transport at startup in non-prod
      if (process.env.NODE_ENV !== 'production') {
        try {
          const result = await verifyEmailTransport();
          if (result.ok) {
            console.log('✅ Email transport verified');
          } else {
            console.warn('⚠️ Email transport verification failed:', result.message || result.reason);
          }
        } catch (err) {
          console.warn('⚠️ Email transport verification error:', err && err.message ? err.message : String(err));
        }
      }
    });
  })
  .catch((error) => {
    console.error('❌ Failed to initialize database:', error);
    console.error('Stack trace:', error.stack);
    process.exit(1);
  });
