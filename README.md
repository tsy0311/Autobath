# AUTOBATH Website

A modern, full-stack website for AUTOBATH car detailing services built with a React frontend and Supabase.

## 🚗 Features

- **Modern React Frontend** with responsive design
- **Shopping Cart** with persistent storage
- **Product Management** with categories and inventory
- **Order Management**
- **Supabase** for data, sign-in and file storage

## 🛠️ Tech Stack

### Frontend
- React 18
- React Router DOM
- Axios for API calls
- React Toastify for notifications
- React Icons
- CSS3 with custom properties

### Data
- Supabase (schema in `supabase/migrations/`)

## 📁 Project Structure

```
AutoBath/
├── frontend/                 # React frontend
│   ├── public/
│   ├── src/
│   │   ├── components/      # Reusable components
│   │   ├── pages/          # Page components
│   │   ├── context/        # React context
│   │   ├── services/       # API services
│   │   └── styles/         # CSS files
│   └── package.json
├── supabase/                # Migrations and tests
└── package.json            # Root package.json
```

## 🚀 Quick Start

### Prerequisites
- Node.js (v18 or higher)
- npm or yarn
- Git

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/tsy0311/carwash.git
   cd carwash
   ```

2. **Quick Setup (Automated):**
   ```bash
   # Windows
   setup.bat
   
   # Mac/Linux
   chmod +x setup.sh
   ./setup.sh
   ```

3. **Manual Setup:**
   ```bash
   # Install all dependencies
   npm run install-all
   
   # Create environment files
   # See SETUP_OTHER_DEVICE.md for detailed instructions
   ```

4. **Start the development server:**
   ```bash
   npm run dev
   ```

This starts the frontend on `http://localhost:5173`.

### 🖥️ Running on Other Devices

For detailed instructions on setting up the project on any device, see:
- **[SETUP_OTHER_DEVICE.md](SETUP_OTHER_DEVICE.md)** - Complete setup guide
- **[QUICK_DEPLOY.md](QUICK_DEPLOY.md)** - Quick deployment guide
- **[DEPLOYMENT.md](DEPLOYMENT.md)** - Full deployment documentation

## 📱 Features Overview

### Frontend Features
- **Responsive Design** - Works on all devices
- **Shopping Cart** - Add/remove products, quantity management
- **Contact Form** - Send inquiries with email notifications
- **Product Catalog** - Browse products by category
- **Order Checkout** - Complete order process with email confirmation

## 🎨 Customization

### Styling
- CSS custom properties in `frontend/src/index.css`
- Component-specific styles in individual CSS files
- Responsive design with mobile-first approach

## 🚀 Deployment

### Frontend (React)
```bash
cd frontend
npm run build
```
Deploy the `build` folder to your hosting service.

### Production Considerations
- Use environment variables for sensitive data
- Set up proper database backups
- Configure HTTPS
- Set up monitoring and logging

## 📞 Contact Information

**AUTOBATH**
- Address: 13 jalan rakan 12/2 Cheras, 43200 Kajang, Selangor
- Phone: (+60) 167700033
- Email: autobath36@gmail.com

## 📄 License

This project is licensed under the MIT License.

---

**Built with ❤️ for AUTOBATH Car Detailing Services**
