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
- Node.js (v22.12 or higher)
- npm or yarn
- Git

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/tsy0311/carwash.git
   cd carwash
   ```

2. **Setup:**
   ```bash
   # Install all dependencies
   npm run install-all
   ```

3. **Start the development server:**
   ```bash
   npm run dev
   ```

This starts the frontend on `http://localhost:5173`.

## 📱 Features Overview

### Frontend Features
- **Responsive Design** - Works on all devices
- **Shopping Cart** - Add/remove products, quantity management
- **Contact Form** - Send inquiries, saved to the database (the owner gets an alert email once email alerts are set up)
- **Product Catalog** - Browse products by category
- **Order Checkout** - Place an order with a payment receipt, saved to the database (no email to the customer; the owner gets an alert email once email alerts are set up)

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
