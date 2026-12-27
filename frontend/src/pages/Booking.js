import React, { useEffect, useRef, useState } from 'react';
import { FaClock, FaCheck, FaCalendarAlt } from 'react-icons/fa';
import { toast } from 'react-toastify';
import { isBookableDate } from '../utils/bookingWindow';
import { createBookingSubmitter, dbServiceId, getBookingAdapter, isMockMode } from '../services/bookingAdapter';
import BookingConfirmation from '../components/BookingConfirmation';
import { clearConfirmation, loadConfirmation, saveConfirmation } from '../utils/confirmationStore';
import { WHATSAPP_URL } from '../constants/shop';

// Cards are divs with headings inside, so they cannot be <button>; this makes them
// operable by keyboard and announced as toggle buttons.
const selectable = (selected, onSelect) => ({
  role: 'button',
  tabIndex: 0,
  'aria-pressed': !!selected,
  onClick: onSelect,
  onKeyDown: (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect();
    }
  },
});

const steps = [
  { id: 1, title: 'Select Service' },
  { id: 2, title: 'Choose Time' },
  { id: 3, title: 'Your Details' },
  { id: 4, title: 'Review & Confirm' }
];

const Booking = () => {
  const adapter = getBookingAdapter();
  const submitter = useRef(null);
  if (!submitter.current) submitter.current = createBookingSubmitter(adapter);
  // Mock mode only: result of the last submit. Live has no reference, expiry or status to show yet (A1/A2).
  const [outcome, setOutcome] = useState(() => (isMockMode() ? loadConfirmation() : null));
  // Live only: a request got no answer. The server ignores the idempotency key, so do not send another.
  const [unanswered, setUnanswered] = useState(false);
  const [currentStep, setCurrentStep] = useState(1);
  const [date, setDate] = useState('');
  const [availableSlots, setAvailableSlots] = useState([]);
  const [existingBookings, setExistingBookings] = useState([]);
  const [bufferTime, setBufferTime] = useState(15);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState(false);
  const [slotsRefresh, setSlotsRefresh] = useState(0); // bump to reload availability with the same constraints
  const [slot, setSlot] = useState('');

  // Service selection
  const [selectedService, setSelectedService] = useState(null);
  const [selectedPackage, setSelectedPackage] = useState(null);
  const [services, setServices] = useState([]);
  const [packages, setPackages] = useState([]);
  const [vehicleType, setVehicleType] = useState('suv');
  const [serviceType, setServiceType] = useState('package'); // package or individual
  const [motorcycleCategory, setMotorcycleCategory] = useState('normal'); // normal | sportbike

  // Customer details
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  // Removed touchedSlot mobile workaround; rely on native click for better mobile compatibility

  // Internal calendar state (replaces native date picker for cross-device support)
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d;
  });

  // Simplified: rely on native click events for mobile to avoid suppressed interactions
  const openDatePicker = () => setIsCalendarOpen((v) => !v);

  const formatYYYYMMDD = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };


  const buildCalendarDays = (monthStart) => {
    // monthStart is set to the 1st of the month
    const start = new Date(monthStart);
    const startWeekday = (start.getDay() + 6) % 7; // make Monday=0 for nicer grid
    const daysInMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    const days = [];
    // Leading blanks
    for (let i = 0; i < startWeekday; i++) days.push(null);
    // Actual days
    for (let d = 1; d <= daysInMonth; d++) {
      days.push(new Date(start.getFullYear(), start.getMonth(), d));
    }
    // Trailing to complete weeks
    const tail = (7 - (days.length % 7)) % 7;
    for (let i = 0; i < tail; i++) days.push(null);
    return days;
  };

  const handleSelectCalendarDate = (d) => {
    if (!d) return;
    if (!isBookableDate(formatYYYYMMDD(d))) return;
    setDate(formatYYYYMMDD(d));
    setIsCalendarOpen(false);
  };




  // Load services and packages on component mount
  useEffect(() => {
    const loadData = async () => {
      try {
        setLoading(true);
        const catalog = await adapter.loadCatalog();
        setServices(catalog.services);
        setPackages(catalog.packages);
      } catch (error) {
        console.error('Error loading services/packages:', error);
        console.error('Error details:', {
          message: error.message,
          status: error.response?.status,
          statusText: error.response?.statusText,
          data: error.response?.data,
          config: error.config
        });
        toast.error(`Failed to load services/packages: ${error.message}`);
      } finally {
        setLoading(false);
      }
    };
    loadData();
  }, []);

  // Check URL parameters for pre-selected service/package
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const serviceId = urlParams.get('service');
    const packageId = urlParams.get('package');
    const type = urlParams.get('type');

    if (packageId && type === 'package') {
      setServiceType('package');
      const packageData = packages.find(p => p.id === parseInt(packageId));
      if (packageData) {
        setSelectedPackage(packageData);
        setSelectedService(null);
        setCurrentStep(2);
      }
    } else if (serviceId && type === 'individual') {
      setServiceType('individual');
      // Find service by ID from API data
      const serviceData = services.find(s => s.id === parseInt(serviceId));
      if (serviceData) {
        setSelectedService(serviceData);
        setSelectedPackage(null);
        setCurrentStep(2);
      }
    }
  }, [packages, services]);


  // Load available slots when date changes. Old options are dropped first, so a failed load never leaves them selectable.
  useEffect(() => {
    let stale = false;
    setAvailableSlots([]);
    setExistingBookings([]);
    setSlotsError(false);
    setSlot('');
    if (!date || (!selectedPackage && !selectedService)) {
      setSlotsLoading(false);
      return;
    }
    
    setSlotsLoading(true);
    
    // Calculate estimated duration
    const duration = selectedPackage?.duration_minutes || selectedService?.duration_minutes || 60;
    
    // Check if service requires daytime booking (coating or polish)
    const serviceName = selectedPackage?.name || selectedService?.name || '';
    const requiresDaytime = serviceName.toLowerCase().includes('coating') || serviceName.toLowerCase().includes('polish');
    
    adapter
      .getAvailability({ date, duration, requiresDaytime })
      .then((data) => {
        if (stale) return;
        let slots = data?.slots || [];
        
        // Filter slots for daytime services (coating/polish)
        if (requiresDaytime) {
          slots = slots.filter(slot => {
            const [hours, minutes] = slot.split(':').map(Number);
            const slotTime = hours + (minutes / 60);
            const endTime = slotTime + (duration / 60);
            
            // Ensure service can complete before 1am (shop closes at 1am)
            // For 8-hour polish, latest start time is 6pm (18:00)
            // For 6-hour coating, latest start time is 8pm (20:00)
            const maxStartTime = 24 - (duration / 60) - 2; // 2 hours buffer before closing
            
            return slotTime <= maxStartTime;
          });
        }
        
        setAvailableSlots(slots);
        setExistingBookings(data?.existingBookings || []);
        setBufferTime(data?.bufferTime || 15);
        
        if (data?.closed) {
          toast.info('We are closed on the selected date. Please choose another day.');
        } else if (slots.length === 0 && data?.existingBookings?.length > 0) {
          if (requiresDaytime) {
            toast.warning(`No available daytime slots for ${serviceName}. This service requires completion before shop closing (1am). Please choose an earlier time slot.`);
          } else {
            toast.warning(`No available slots for this service duration (${formatDuration(duration)}). The bay is fully booked on this date.`);
          }
        } else if (slots.length === 0) {
          if (requiresDaytime) {
            toast.info(`No available daytime slots for ${serviceName}. Please choose an earlier time slot to ensure completion before shop closing (1am).`);
          } else {
            toast.info('No available time slots for the selected date and service.');
          }
        } else if (requiresDaytime) {
          toast.info(`Daytime booking required for ${serviceName}. Service must complete before shop closing (1am).`);
        }
      })
      .catch(() => {
        if (stale) return;
        setSlotsError(true);
        toast.error('Failed to load availability');
      })
      .finally(() => { if (!stale) setSlotsLoading(false); });
    return () => { stale = true; };
  }, [date, selectedPackage, selectedService, slotsRefresh]);

  const canProceedStep1 = selectedPackage || !!selectedService; // Packages or individual services
  const canProceedStep2 = date && slot;
  const canProceedStep3 = name && email;

  const goNext = () => setCurrentStep((s) => Math.min(4, s + 1));
  const goBack = () => setCurrentStep((s) => Math.max(1, s - 1));

  const formatDuration = (minutes) => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    if (hours > 0) {
      return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    }
    return `${mins}m`;
  };

  // Calculate package price based on vehicle type
  // Latest pricing structure (2024) - Hatchback and Sedan have same price
  const calculatePackagePrice = (packageData, vehicleType) => {
    const basePrice = packageData.base_price || 0;
    const packageName = packageData.name || '';
    
    // Normalize vehicle type
    let normalizedType = vehicleType;
    if (vehicleType === 'sedan/suv') {
      normalizedType = 'sedan'; // Default to sedan for combined type
    }
    
    // Basic Wash - Hatchback and Sedan same price (RM80)
    if (packageName.includes('Basic Wash')) {
      if (normalizedType === 'hatchback' || normalizedType === 'sedan' || packageName.includes('Hatchback') || packageName.includes('Sedan')) {
        return 80;
      }
      if (normalizedType === 'suv' || packageName.includes('SUV')) {
        return 90;
      }
      if (normalizedType === 'truck' || normalizedType === 'mpv' || normalizedType === 'truck/mpv' || packageName.includes('Truck') || packageName.includes('MPV')) {
        return 100;
      }
      return 80; // Default to sedan price
    }
    
    // Premium Wash - Hatchback and Sedan same price (RM100)
    if (packageName.includes('Premium Wash')) {
      if (normalizedType === 'hatchback' || normalizedType === 'sedan' || packageName.includes('Hatchback') || packageName.includes('Sedan')) {
        return 100;
      }
      if (normalizedType === 'suv' || packageName.includes('SUV')) {
        return 110;
      }
      if (normalizedType === 'truck' || normalizedType === 'mpv' || normalizedType === 'truck/mpv' || packageName.includes('Truck') || packageName.includes('MPV')) {
        return 120;
      }
      return 100; // Default to sedan price
    }
    
    // Ultra Wash - Hatchback and Sedan same price (RM200)
    if (packageName.includes('Ultra')) {
      if (normalizedType === 'hatchback' || normalizedType === 'sedan' || packageName.includes('Hatchback') || packageName.includes('Sedan')) {
        return 200;
      }
      if (normalizedType === 'suv' || packageName.includes('SUV')) {
        return 230;
      }
      if (normalizedType === 'truck' || normalizedType === 'mpv' || normalizedType === 'truck/mpv' || packageName.includes('Truck') || packageName.includes('MPV')) {
        return 250;
      }
      return 200; // Default to sedan price
    }
    
    // Use base price if no match
    return basePrice;
  };

  // Calculate price based on vehicle type and service
  // Latest pricing structure (2024) - Hatchback/Sedan have same price
  const calculateServicePrice = (service, vehicleType) => {
    const basePrice = service.base_price;
    
    // Basic Wash
    if (service.name.includes('Basic Wash')) {
      if (vehicleType === 'hatchback/sedan') {
        return 80;
      }
      if (vehicleType === 'suv') {
        return 90;
      }
      if (vehicleType === 'truck/mpv') {
        return 100;
      }
      if (vehicleType === 'motorcycle') {
        return 45;
      }
      return 80; // Default to hatchback/sedan price
    }
    
    // Premium Wash
    if (service.name.includes('Premium Wash')) {
      if (vehicleType === 'hatchback/sedan') {
        return 100;
      }
      if (vehicleType === 'suv') {
        return 110;
      }
      if (vehicleType === 'truck/mpv') {
        return 120;
      }
      if (vehicleType === 'motorcycle') {
        return 75;
      }
      return 100; // Default to hatchback/sedan price
    }
    
    // Ultra Wash
    if (service.name.includes('Ultra') || service.name.includes('Ultra Wash')) {
      if (vehicleType === 'hatchback/sedan') {
        return 200;
      }
      if (vehicleType === 'suv') {
        return 230;
      }
      if (vehicleType === 'truck/mpv') {
        return 250;
      }
      if (vehicleType === 'motorcycle') {
        return 115;
      }
      return 200; // Default to hatchback/sedan price
    }
    
    // 4 Step Polish Wax
    if (service.name.includes('4 Step Polish Wax') || service.name.includes('Polish Wax')) {
      if (vehicleType === 'hatchback/sedan') {
        return 360;
      }
      if (vehicleType === 'suv') {
        return 460;
      }
      if (vehicleType === 'truck/mpv') {
        return 560;
      }
      return 360; // Default to hatchback/sedan price
    }
    
    // 4 Steps Polish Ceramic Coating
    if (service.name.includes('Polish Ceramic Coating') || service.name.includes('Ceramic Coating')) {
      if (vehicleType === 'hatchback/sedan') {
        return 1100;
      }
      if (vehicleType === 'suv') {
        return 1300;
      }
      if (vehicleType === 'truck/mpv') {
        return 1500;
      }
      return 1100; // Default to hatchback/sedan price
    }
    
    // Add-on Services
    if (service.name.includes('Fabric Seat Cleaning')) {
      return 40;
    }
    if (service.name.includes('Leather Seat Cleaning')) {
      return 40;
    }
    if (service.name.includes('Engine Bay Wash and Coat')) {
      return 80;
    }
    if (service.name.includes('Part Polish')) {
      return 35; // Minimum price, can vary up to 50
    }
    if (service.name.includes('Steam Interior')) {
      return 30;
    }
    if (service.name.includes('Carpet Wash')) {
      return 40;
    }
    if (service.name.includes('Rim Out Wash')) {
      return 100;
    }
    
    // For other services, use base price
    return basePrice;
  };

  const resetWizard = () => {
    clearConfirmation();
    setOutcome(null);
    submitter.current = null; // a new booking is a new intent: never replay the previous result
    setCurrentStep(1);
    setDate('');
    setSlot('');
    setName('');
    setEmail('');
    setPhone('');
    setNotes('');
    setSelectedPackage(null);
    setSelectedService(null);
    setServiceType('package');
  };

  const handleSubmit = async () => {
    if (submitting || unanswered || !slot) return;
    if (!isBookableDate(date)) { toast.error('Select a date within 60 days.'); return; }
    setSubmitting(true);
    try {
      const serviceName = selectedPackage?.name || selectedService?.name;
      const duration = selectedPackage?.duration_minutes || selectedService?.duration_minutes || 60;
      const result = await submitter.current.submit({
        name,
        email,
        phone,
        service: serviceName,
        date,
        timeSlot: slot,
        notes,
        vehicleType,
        serviceType,
        packageId: selectedPackage?.id,
        serviceId: dbServiceId(selectedService?.id),
        duration
      });
      if (result.kind === 'conflict') {
        toast.error(result.message || 'That slot conflicts with another booking.', { autoClose: 5000 });
        setOutcome(null);
        setSlot('');
        setSlotsRefresh((n) => n + 1);
        setCurrentStep(2);
      } else if (isMockMode()) {
        const record = result.ok ? { ...result, service: serviceName, date, timeSlot: slot } : result;
        if (result.ok) saveConfirmation(record);
        setOutcome(record); // a failure keeps the details for Retry or Edit
      } else if (result.ok) {
        toast.success('Booking request submitted! Pending requests hold your slot for up to 24 hours or until the appointment starts. Keep this confirmation; for changes, contact us on WhatsApp.');
        resetWizard();
      } else if (result.kind === 'network') {
        setUnanswered(true);
      } else {
        toast.error(`Booking failed: ${result.message}`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-primary via-secondary to-secondary-dark flex items-center justify-center">
        <div className="text-center text-white">
          <div className="spinner mb-4"></div>
          <h2 className="text-2xl font-bold mb-2">Loading Packages...</h2>
          <p className="text-white/80">Please wait while we load our service packages.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary via-secondary to-secondary-dark">
      <div className="relative min-h-screen py-12">
        <div className="container">
          <div className="text-center mb-12">
            <h2 className="text-4xl md:text-5xl font-bold text-white mb-4">Book an Appointment</h2>
            <p className="text-xl text-white/90">Quick, friendly, and step-by-step—like a simple form.</p>
            {isMockMode() && (
              <p role="note" className="mt-3 inline-block rounded bg-yellow-300 px-3 py-1 text-sm font-semibold text-black">
                MOCK MODE: synthetic data, nothing is sent or saved
              </p>
            )}
          </div>

          <div className="bg-white rounded-2xl shadow-2xl p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto">
            {isMockMode() && outcome ? (
              <BookingConfirmation
                record={outcome}
                retrying={submitting}
                onRetry={handleSubmit}
                onEdit={() => { setOutcome(null); setCurrentStep(4); }}
                onNewBooking={resetWizard}
              />
            ) : (
            <>
            <div className="flex items-center justify-between mb-6 sm:mb-8">
              {steps.map((s, idx) => (
                <div key={s.id} className="flex items-center flex-1">
                  <div aria-current={currentStep === s.id ? 'step' : undefined} className={`flex flex-col items-center ${
                    currentStep === s.id ? 'text-secondary' : 
                    currentStep > s.id ? 'text-green-600' : 'text-gray-400'
                  }`}>
                    <div className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-xs sm:text-sm font-bold mb-1 sm:mb-2 ${
                      currentStep === s.id ? 'bg-secondary text-white' : 
                      currentStep > s.id ? 'bg-green-600 text-white' : 'bg-gray-200 text-gray-500'
                    }`}>
                      {currentStep > s.id ? <FaCheck /> : s.id}
                    </div>
                    <div className="text-xs sm:text-sm font-medium text-center hidden sm:block">{s.title}</div>
                    <div className="text-xs font-medium text-center block sm:hidden">
                      {s.title.split(' ')[0]}
                    </div>
                  </div>
                  {idx < steps.length - 1 && (
                    <div className={`flex-1 h-0.5 mx-2 sm:mx-4 ${
                      currentStep > s.id ? 'bg-green-600' : 'bg-gray-200'
                    }`} />
                  )}
                </div>
              ))}
            </div>

            {currentStep === 1 && (
              <div className="space-y-6">
                <div className="text-center">
                  <h3 className="text-2xl font-bold text-primary mb-6">Select Your Service</h3>
                  
                  {/* Vehicle Type Selection */}
                  <div className="mb-6">
                    <p id="vehicle-label" className="block text-sm font-medium text-gray-700 mb-3">Vehicle type</p>
                    <div role="group" aria-labelledby="vehicle-label" className="grid grid-cols-2 md:grid-cols-4 gap-3 max-w-2xl mx-auto">
                      <button
                        type="button"
                        aria-pressed={vehicleType === 'motorcycle'}
                        className={`px-4 py-3 rounded-lg font-medium transition-colors ${
                          vehicleType === 'motorcycle' ? 'bg-secondary text-white shadow-lg' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                        }`}
                        onClick={() => { 
                          setVehicleType('motorcycle'); 
                          setSelectedService(null); 
                          setSelectedPackage(null);
                        }}
                      >
                        Motorcycle
                      </button>
                      <button
                        type="button"
                        aria-pressed={vehicleType === 'hatchback/sedan'}
                        className={`px-4 py-3 rounded-lg font-medium transition-colors ${
                          vehicleType === 'hatchback/sedan' ? 'bg-secondary text-white shadow-lg' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                        }`}
                        onClick={() => { 
                          setVehicleType('hatchback/sedan'); 
                          setSelectedService(null); 
                          setSelectedPackage(null);
                        }}
                      >
                        Hatchback/Sedan
                      </button>
                      <button
                        type="button"
                        aria-pressed={vehicleType === 'suv'}
                        className={`px-4 py-3 rounded-lg font-medium transition-colors ${
                          vehicleType === 'suv' ? 'bg-secondary text-white shadow-lg' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                        }`}
                        onClick={() => { 
                          setVehicleType('suv'); 
                          setSelectedService(null); 
                          setSelectedPackage(null);
                        }}
                      >
                        SUV
                      </button>
                      <button
                        type="button"
                        aria-pressed={vehicleType === 'truck/mpv'}
                        className={`px-4 py-3 rounded-lg font-medium transition-colors ${
                          vehicleType === 'truck/mpv' ? 'bg-secondary text-white shadow-lg' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                        }`}
                        onClick={() => { 
                          setVehicleType('truck/mpv'); 
                          setSelectedService(null); 
                          setSelectedPackage(null);
                        }}
                      >
                        Truck/MPV
                      </button>
                    </div>
                  </div>

                  {vehicleType === 'motorcycle' ? (
                    <>
                      <div className="mb-6">
                        <label className="block text-sm font-medium text-gray-700 mb-2">Motorcycle Category</label>
                        <div className="flex justify-center gap-3">
                          <button
                            type="button"
                            aria-pressed={motorcycleCategory === 'normal'}
                            className={`px-4 py-2 rounded-lg font-medium ${motorcycleCategory === 'normal' ? 'bg-secondary text-white' : 'bg-gray-200 text-gray-700'}`}
                            onClick={() => { setMotorcycleCategory('normal'); setSelectedService(null); }}
                          >
                            Normal Bike
                          </button>
                          <button
                            type="button"
                            aria-pressed={motorcycleCategory === 'sportbike'}
                            className={`px-4 py-2 rounded-lg font-medium ${motorcycleCategory === 'sportbike' ? 'bg-secondary text-white' : 'bg-gray-200 text-gray-700'}`}
                            onClick={() => { setMotorcycleCategory('sportbike'); setSelectedService(null); }}
                          >
                            Sportbike
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {(() => {
                          // Filter motorcycle services and deduplicate by name
                          const motorcycleServices = services
                            .filter(svc => svc.category === 'Motorcycle' && svc.bike_type === motorcycleCategory)
                            .filter((svc, index, self) => 
                              index === self.findIndex(s => s.name === svc.name && s.bike_type === svc.bike_type)
                            );
                          
                          if (motorcycleServices.length === 0) {
                            return (
                              <div className="col-span-full text-center text-gray-600 py-8">
                                No motorcycle services available for {motorcycleCategory === 'normal' ? 'Normal Bike' : 'Sportbike'}
                              </div>
                            );
                          }
                          return motorcycleServices.map((svc) => (
                            <div
                              key={svc.id}
                              className={`p-6 border-2 rounded-xl cursor-pointer transition-all relative h-full ${
                                selectedService?.id === svc.id
                                  ? 'border-secondary bg-secondary/5 shadow-lg'
                                  : 'border-gray-200 hover:border-secondary hover:shadow-md'
                              }`}
                              {...selectable(selectedService?.id === svc.id, () => setSelectedService(svc))}
                            >
                              <div className="flex flex-col justify-between h-full">
                                <div className="flex justify-between items-start mb-4">
                                  <div className="flex-1">
                                    <h4 className="text-lg font-semibold text-primary mb-2">
                                      {svc.name.replace(' - Normal Bike', '').replace(' - Sportbike', '')}
                                    </h4>
                                    {svc.description && (
                                      <p className="text-gray-600">{svc.description}</p>
                                    )}
                                  </div>
                                  <div className={`w-6 h-6 rounded-full flex items-center justify-center ml-4 flex-shrink-0 ${
                                    selectedService?.id === svc.id
                                      ? 'bg-secondary text-white'
                                      : 'border-2 border-gray-300'
                                  }`}>
                                    {selectedService?.id === svc.id && <FaCheck className="text-sm" />}
                                  </div>
                                </div>
                                <div className="space-y-2 text-sm mt-auto">
                                  <div className="flex justify-between items-center">
                                    <span className="font-semibold text-secondary text-lg">RM {calculateServicePrice(svc, vehicleType).toFixed(2)}</span>
                                    <div className="flex items-center gap-1 text-gray-500">
                                      <FaClock className="text-xs" />
                                      <span>{Math.floor(svc.duration_minutes / 60)}h {svc.duration_minutes % 60}m</span>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          ));
                        })()}
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Service Type Selection */}
                      <div className="mb-6">
                        <div className="flex justify-center space-x-4">
                          <button
                            type="button"
                            aria-pressed={serviceType === 'package'}
                            className={`px-6 py-3 rounded-lg font-medium transition-all ${
                              serviceType === 'package'
                                ? 'bg-secondary text-white shadow-lg'
                                : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                            }`}
                            onClick={() => {
                              setServiceType('package');
                              setSelectedService(null);
                            }}
                          >
                            Service Packages
                          </button>
                          <button
                            type="button"
                            aria-pressed={serviceType === 'individual'}
                            className={`px-6 py-3 rounded-lg font-medium transition-all ${
                              serviceType === 'individual'
                                ? 'bg-secondary text-white shadow-lg'
                                : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                            }`}
                            onClick={() => {
                              setServiceType('individual');
                              setSelectedPackage(null);
                            }}
                          >
                            Add-on Services
                          </button>
                        </div>
                      </div>

                      {/* Service Packages - Only show Basic, Premium, Ultra, 4 Step Polish Wax, 4 Steps Polish Ceramic Coating */}
                      {serviceType === 'package' && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {packages
                            .filter(pkg => {
                              // Only show the 5 main services
                              const pkgName = pkg.name || '';
                              const isMainService = 
                                pkgName.includes('Basic Wash') ||
                                pkgName.includes('Premium Wash') ||
                                pkgName.includes('Ultra') ||
                                pkgName.includes('4 Step Polish Wax') ||
                                pkgName.includes('4 Steps Polish Ceramic Coating') ||
                                pkgName.includes('Polish Ceramic Coating');
                              
                              if (!isMainService) return false;
                              
                              // Handle vehicle type matching
                              const pkgVehicleType = pkg.vehicle_type || '';
                              if (vehicleType === 'hatchback/sedan') {
                                // Show only sedan packages (not hatchback) to avoid duplicates since they have same price
                                return (pkgVehicleType === 'sedan' || pkg.name.includes('Sedan')) && !pkg.name.includes('Hatchback');
                              }
                              if (vehicleType === 'suv') {
                                // Show only SUV packages
                                return pkgVehicleType === 'suv' || pkg.name.includes('SUV');
                              }
                              if (vehicleType === 'truck/mpv') {
                                return pkgVehicleType === 'truck/mpv' || pkgVehicleType === 'truck' || pkgVehicleType === 'mpv' ||
                                       pkg.name.includes('Truck') || pkg.name.includes('MPV');
                              }
                              // Default match
                              return pkgVehicleType === vehicleType || pkg.name.toLowerCase().includes(vehicleType.toLowerCase());
                            })
                            .sort((a, b) => {
                              // Sort: Basic (1), Premium (2), Ultra (3), 4 Step Polish Wax (4), 4 Steps Polish Ceramic Coating (5)
                              const order = { 
                                'Basic': 1, 
                                'Premium': 2, 
                                'Ultra': 3,
                                '4 Step': 4,
                                '4 Steps': 5
                              };
                              const aFirst = a.name.split(' ')[0];
                              const bFirst = b.name.split(' ')[0];
                              return (order[aFirst] || 99) - (order[bFirst] || 99);
                            })
                            .map(packageData => (
                            <div 
                              key={packageData.id}
                              className={`p-6 border-2 rounded-xl cursor-pointer transition-all relative h-full ${
                                selectedPackage?.id === packageData.id 
                                  ? 'border-secondary bg-secondary/5 shadow-lg' 
                                  : 'border-gray-200 hover:border-secondary hover:shadow-md'
                              }`}
                              {...selectable(selectedPackage?.id === packageData.id, () => setSelectedPackage(packageData))}
                            >
                              {packageData.is_popular === 1 && (
                                <div className="absolute -top-2 -right-2 bg-red-500 text-white px-3 py-1 rounded-full text-xs font-bold">
                                  Popular
                                </div>
                              )}
                              <div className="flex flex-col justify-between h-full">
                                <div className="flex justify-between items-start mb-4">
                                  <div className="flex-1">
                                    <h4 className="text-lg font-semibold text-primary mb-2">
                                      {packageData.name.replace(' - Hatchback', '').replace(' - Sedan', '').replace(' - SUV', '').replace(' - Sedan/SUV', '').replace(' - Truck/MPV', '').replace(' - Truck', '').replace(' - MPV', '')}
                                      {(packageData.name.toLowerCase().includes('coating') || packageData.name.toLowerCase().includes('polish')) && (
                                        <span className="ml-2 text-xs bg-orange-100 text-orange-800 px-2 py-1 rounded-full">
                                          Daytime Only
                                        </span>
                                      )}
                                    </h4>
                                  </div>
                                  <div className={`w-6 h-6 rounded-full flex items-center justify-center ml-4 flex-shrink-0 ${
                                    selectedPackage?.id === packageData.id 
                                      ? 'bg-secondary text-white' 
                                      : 'border-2 border-gray-300'
                                  }`}>
                                    {selectedPackage?.id === packageData.id && <FaCheck className="text-sm" />}
                                  </div>
                                </div>
                                <div className="space-y-2 text-sm mt-auto">
                                  <div className="flex justify-between items-center">
                                    <span className="font-semibold text-secondary text-lg">RM {calculatePackagePrice(packageData, vehicleType).toFixed(2)}</span>
                                    <div className="flex items-center gap-1 text-gray-500">
                                      <FaClock /> {formatDuration(packageData.duration_minutes)}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Add-on Services */}
                      {serviceType === 'individual' && (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {[
                            { name: 'Fabric Seat Cleaning', price: 40, note: 'Per seat', duration: 30 },
                            { name: 'Leather Seat Cleaning', price: 40, note: 'Per seat', duration: 30 },
                            { name: 'Engine Bay Wash and Coat', price: 80, note: '', duration: 45 },
                            { name: 'Part Polish', price: '35-50', note: 'Varies by area', duration: 60 },
                            { name: 'Steam Interior', price: 30, note: '', duration: 45 },
                            { name: 'Carpet Wash', price: 40, note: '', duration: 30 },
                            { name: 'Rim Out Wash', price: 100, note: '', duration: 60 }
                          ].map((addon, index) => (
                            <div
                              key={index}
                              className={`p-6 border-2 rounded-xl cursor-pointer transition-all relative h-full ${
                                selectedService?.name === addon.name
                                  ? 'border-secondary bg-secondary/5 shadow-lg'
                                  : 'border-gray-200 hover:border-secondary hover:shadow-md'
                              }`}
                              {...selectable(selectedService?.name === addon.name, () => setSelectedService({
                                id: `addon-${index}`,
                                name: addon.name,
                                base_price: typeof addon.price === 'string' ? 35 : addon.price,
                                duration_minutes: addon.duration,
                                description: addon.note
                              }))}
                            >
                              <div className="flex flex-col justify-between h-full">
                                <div className="flex justify-between items-start mb-4">
                                  <div className="flex-1">
                                    <h4 className="text-lg font-semibold text-primary mb-2">
                                      {addon.name}
                                      {addon.note && (
                                        <span className="block text-sm text-gray-500 mt-1 font-normal">
                                          {addon.note}
                                        </span>
                                      )}
                                    </h4>
                                  </div>
                                  <div className={`w-6 h-6 rounded-full flex items-center justify-center ml-4 flex-shrink-0 ${
                                    selectedService?.name === addon.name ? 'bg-secondary text-white' : 'border-2 border-gray-300'
                                  }`}>
                                    {selectedService?.name === addon.name && <FaCheck className="text-sm" />}
                                  </div>
                                </div>
                                <div className="space-y-2 text-sm mt-auto">
                                  <div className="flex justify-between items-center">
                                    <span className="font-semibold text-secondary text-lg">
                                      RM {typeof addon.price === 'string' ? addon.price : addon.price.toFixed(2)}
                                    </span>
                                    <div className="flex items-center gap-1 text-gray-500">
                                      <FaClock className="text-xs" />
                                      <span>{Math.floor(addon.duration / 60)}h {addon.duration % 60}m</span>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                </div>

                <div className="flex justify-center sm:justify-end mt-6 sm:mt-8">
                  <button 
                    className="btn w-full sm:w-auto" 
                    disabled={!canProceedStep1} 
                    onClick={goNext}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}

            {currentStep === 2 && (
              <div className="space-y-6">
                <div className="text-center">
                  <h3 className="text-2xl font-bold text-primary mb-4">Choose Date & Time</h3>
                  
                  {/* Single Bay Info Box */}
                  <div className="bg-gradient-to-r from-secondary/10 to-secondary/5 border-l-4 border-secondary rounded-lg p-4 mb-6 text-left">
                    <p className="text-sm text-gray-700">
                      <span className="font-bold text-secondary">🏪 Single Bay System:</span> We have one premium washing bay to ensure each vehicle gets our full attention. Time slots shown are based on your service duration and include a {bufferTime}-minute cleanup buffer.
                    </p>
                  </div>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="form-group">
                      <p id="date-label" className="block text-sm font-medium text-gray-700 mb-2">Select date (up to 60 days ahead)</p>
                      <button
                        type="button"
                        onClick={openDatePicker}
                        className={`w-full px-4 py-3 border-2 rounded-lg font-medium transition-all ${
                          date
                            ? 'border-secondary text-secondary hover:bg-secondary/5'
                            : 'border-gray-300 text-gray-700 hover:border-secondary hover:bg-secondary/5'
                        }`}
                        aria-labelledby="date-label"
                        aria-haspopup="dialog"
                        aria-expanded={isCalendarOpen}
                      >
                        {date
                          ? new Date(date).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
                          : 'Choose date'}
                      </button>

                      {isCalendarOpen && (
                        <div role="dialog" aria-label="Choose date" className="mt-3 p-4 border-2 rounded-xl bg-white shadow-xl">
                          <div className="flex items-center justify-between mb-3">
                            <button
                              type="button"
                              className="px-3 py-1 rounded border hover:bg-gray-50"
                              aria-label="Previous month"
                              onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}
                            >
                              Prev
                            </button>
                            <div className="font-semibold text-primary">
                              {calendarMonth.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
                            </div>
                            <button
                              type="button"
                              className="px-3 py-1 rounded border hover:bg-gray-50"
                              aria-label="Next month"
                              onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}
                            >
                              Next
                            </button>
                          </div>

                          <div className="grid grid-cols-7 gap-1 text-xs font-semibold text-gray-600 mb-2">
                            {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((d) => (
                              <div key={d} className="text-center">{d}</div>
                            ))}
                          </div>

                          <div className="grid grid-cols-7 gap-1">
                            {buildCalendarDays(calendarMonth).map((d, idx) => {
                              if (!d) return <div key={idx} className="h-10" />;
                              const disabled = !isBookableDate(formatYYYYMMDD(d));
                              const selected = date === formatYYYYMMDD(d);
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  disabled={disabled}
                                  aria-pressed={selected}
                                  aria-label={d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                                  onClick={() => handleSelectCalendarDate(d)}
                                  className={`h-10 rounded-lg border text-sm transition-colors ${
                                    selected
                                      ? 'border-secondary bg-secondary text-white'
                                      : disabled
                                        ? 'border-gray-200 text-gray-300'
                                        : 'border-gray-200 hover:border-secondary hover:bg-secondary/5'
                                  }`}
                                >
                                  {d.getDate()}
                                </button>
                              );
                            })}
                          </div>

                          <div className="flex justify-end mt-3">
                            <button
                              type="button"
                              className="px-4 py-2 border rounded-lg hover:bg-gray-50"
                              onClick={() => setIsCalendarOpen(false)}
                            >
                              Close
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="form-group">
                      <label className="block text-sm font-medium text-gray-700 mb-2">Selected Service</label>
                      <div className="p-4 bg-gray-50 rounded-lg">
                        <div className="font-semibold text-primary mb-2">
                          {selectedPackage?.name || selectedService?.name}
                        </div>
                        <div className="flex items-center gap-1 text-sm text-gray-600">
                          <FaClock /> {formatDuration(selectedPackage?.duration_minutes || selectedService?.duration_minutes)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Existing Bookings Timeline */}
                  {date && existingBookings.length > 0 && (
                    <div className="mb-6 bg-blue-50 border-2 border-blue-200 rounded-xl p-4">
                      <h4 className="text-sm font-bold text-blue-900 mb-3 flex items-center gap-2">
                        <FaCalendarAlt /> Existing Bookings on {date}
                      </h4>
                      <div className="space-y-2">
                        {existingBookings.map((booking, index) => (
                          <div key={index} className="bg-white rounded-lg p-3 border border-blue-200">
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <FaClock className="text-blue-600 flex-shrink-0" />
                                <span className="font-semibold text-gray-800">
                                  {booking.time} - {booking.endTime}
                                </span>
                                <span className="text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded-full">
                                  {formatDuration(booking.duration)}
                                </span>
                              </div>
                              <div className="text-sm text-gray-600 truncate">
                                {booking.service || 'Service booked'}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <p className="text-xs text-blue-700 mt-3 italic">
                        ⚠️ Note: {bufferTime}-minute cleanup buffer added between services
                      </p>
                    </div>
                  )}

                  <div className="form-group">
                    <p id="slots-label" className="block text-sm font-medium text-gray-700 mb-2">
                      Available time slots 
                      {availableSlots.length > 0 && (
                        <span role="status" className="ml-2 text-green-600 font-normal">
                          ({availableSlots.length} slot{availableSlots.length !== 1 ? 's' : ''} available)
                        </span>
                      )}
                    </p>
                    {/* Mobile-friendly native select fallback */}
                    {date && availableSlots.length > 0 && (
                      <div className="sm:hidden mb-4">
                        <select
                          aria-label="Time slot"
                          className="w-full px-3 py-3 border-2 rounded-lg"
                          value={slot || ''}
                          onChange={(e) => setSlot(e.target.value)}
                        >
                          <option value="" disabled>
                            {slot ? 'Change time' : 'Choose a time'}
                          </option>
                          {availableSlots.map((s) => (
                            <option key={`opt-${s}`} value={s}>{s}</option>
                          ))}
                        </select>
                      </div>
                    )}
                    {slotsLoading ? (
                      <p className="text-gray-500 text-center py-4">Loading slots...</p>
                    ) : slotsError ? (
                      <div role="alert" className="bg-red-50 border-2 border-red-200 rounded-xl p-6 text-center">
                        <p className="text-red-800 mb-4">We could not load the available times.</p>
                        <button type="button" className="btn btn-outline" onClick={() => setSlotsRefresh((n) => n + 1)}>Try again</button>
                      </div>
                    ) : date ? (
                      availableSlots.length > 0 ? (
                        <div role="group" aria-labelledby="slots-label" className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                          {availableSlots.map((s) => (
                            <button
                              key={s}
                              type="button"
                              aria-pressed={slot === s}
                              className={`p-3 sm:p-4 rounded-lg border-2 transition-all font-medium text-sm sm:text-base min-h-[48px] touch-manipulation ${
                                slot === s 
                                  ? 'border-secondary bg-secondary text-white shadow-lg scale-105' 
                                  : 'border-gray-200 hover:border-secondary hover:bg-secondary/5 active:scale-95'
                              }`}
                              onClick={() => setSlot(s)}
                              onPointerDown={() => setSlot(s)}
                              onTouchStart={() => setSlot(s)}
                              style={{ 
                                touchAction: 'manipulation',
                                WebkitTapHighlightColor: 'transparent',
                                WebkitTouchCallout: 'none',
                                WebkitUserSelect: 'none',
                                userSelect: 'none'
                              }}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="bg-yellow-50 border-2 border-yellow-200 rounded-xl p-6 text-center">
                          <p className="text-yellow-800 font-semibold mb-2">⚠️ No Available Slots</p>
                          <p className="text-sm text-gray-600 mb-4">
                            {existingBookings.length > 0 
                              ? `All time slots are booked for your selected service (${formatDuration(selectedPackage?.duration_minutes || selectedService?.duration_minutes || 60)}). The washing bay can only serve one vehicle at a time.`
                              : 'We are closed on this date or no slots match your service duration.'
                            }
                          </p>
                          <div className="space-y-2 text-sm text-left bg-white rounded-lg p-4">
                            <p className="font-semibold text-gray-800">💡 Suggestions:</p>
                            <ul className="list-disc list-inside space-y-1 text-gray-600">
                              <li>Choose a different date</li>
                              <li>Select a shorter service package</li>
                              <li>Contact us via WhatsApp for special arrangements</li>
                            </ul>
                          </div>
                        </div>
                      )
                    ) : (
                      <p className="text-gray-500 text-center py-4">Pick a date to view availability.</p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row justify-between gap-3 sm:gap-0 mt-6 sm:mt-8">
                  <button className="btn btn-outline order-2 sm:order-1" onClick={goBack}>Back</button>
                  <button className="btn order-1 sm:order-2" disabled={!canProceedStep2} onClick={goNext}>Next</button>
                </div>
              </div>
            )}

            {currentStep === 3 && (
              <div className="space-y-6">
                <div className="text-center">
                  <h3 className="text-2xl font-bold text-primary mb-6">Your Details</h3>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="form-group">
                      <label htmlFor="bk-name" className="block text-sm font-medium text-gray-700 mb-2">Your Name *</label>
                      <input id="bk-name" required autoComplete="name" className="form-control" value={name} onChange={(e) => setName(e.target.value)} placeholder="John Doe" />
                    </div>
                    <div className="form-group">
                      <label htmlFor="bk-email" className="block text-sm font-medium text-gray-700 mb-2">Email *</label>
                      <input id="bk-email" required autoComplete="email" type="email" className="form-control" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="example@gmail.com" />
                    </div>
                  </div>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="form-group">
                      <label htmlFor="bk-phone" className="block text-sm font-medium text-gray-700 mb-2">Phone</label>
                      <input id="bk-phone" type="tel" autoComplete="tel" className="form-control" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+60 1xxxxxxxx" />
                    </div>
                    <div className="form-group">
                      <label htmlFor="bk-notes" className="block text-sm font-medium text-gray-700 mb-2">Notes (optional)</label>
                      <input id="bk-notes" className="form-control" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Any special requests" />
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row justify-between gap-3 sm:gap-0 mt-6 sm:mt-8">
                  <button className="btn btn-outline order-2 sm:order-1" onClick={goBack}>Back</button>
                  <button className="btn order-1 sm:order-2" disabled={!canProceedStep3} onClick={goNext}>Next</button>
                </div>
              </div>
            )}

            {currentStep === 4 && (
              <div className="space-y-6">
                <div className="text-center">
                  <h3 className="text-2xl font-bold text-primary mb-6">Review & Confirm</h3>
                  
                  <div className="bg-gray-50 rounded-xl p-6 space-y-6">
                    <div className="space-y-3">
                      <h4 className="text-lg font-semibold text-primary">Service Details</h4>
                      <div className="space-y-2">
                        <div className="flex justify-between">
                          <span className="text-gray-600">Service:</span>
                          <span className="font-medium">{selectedPackage?.name || selectedService?.name}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">Vehicle Type:</span>
                          <span className="font-medium">{vehicleType.toUpperCase()}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">Duration:</span>
                          <span className="font-medium">{formatDuration(selectedPackage?.duration_minutes || selectedService?.duration_minutes)}</span>
                        </div>
                        <div className="flex justify-between items-center bg-secondary/10 -mx-6 px-6 py-3 rounded mt-3">
                          <span className="text-gray-700 font-semibold">Price:</span>
                          <span className="font-bold text-secondary text-xl">
                            RM {selectedPackage 
                              ? calculatePackagePrice(selectedPackage, vehicleType).toFixed(2)
                              : selectedService 
                                ? calculateServicePrice(selectedService, vehicleType).toFixed(2)
                                : '0.00'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <h4 className="text-lg font-semibold text-primary">Appointment</h4>
                      <div className="space-y-2">
                        <div className="flex justify-between">
                          <span className="text-gray-600">Date:</span>
                          <span className="font-medium">{new Date(date).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">Start Time:</span>
                          <span className="font-medium">{slot}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">Est. Completion:</span>
                          <span className="font-medium text-green-600">
                            {(() => {
                              const duration = selectedPackage?.duration_minutes || selectedService?.duration_minutes || 60;
                              const [hours, minutes] = slot.split(':');
                              const startMinutes = parseInt(hours) * 60 + parseInt(minutes);
                              const endMinutes = startMinutes + duration;
                              const endHours = Math.floor(endMinutes / 60);
                              const endMins = endMinutes % 60;
                              return `${String(endHours).padStart(2, '0')}:${String(endMins).padStart(2, '0')}`;
                            })()}
                          </span>
                        </div>
                        <div className="flex justify-between items-center bg-blue-50 -mx-6 px-6 py-2 rounded">
                          <span className="text-gray-600 text-sm">⏱️ Total Duration:</span>
                          <span className="font-bold text-blue-600">{formatDuration(selectedPackage?.duration_minutes || selectedService?.duration_minutes)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <h4 className="text-lg font-semibold text-primary">Customer Information</h4>
                      <div className="space-y-2">
                        <div className="flex justify-between">
                          <span className="text-gray-600">Name:</span>
                          <span className="font-medium">{name}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">Email:</span>
                          <span className="font-medium">{email}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">Phone:</span>
                          <span className="font-medium">{phone || 'Not provided'}</span>
                        </div>
                        {notes && (
                          <div className="flex justify-between">
                            <span className="text-gray-600">Notes:</span>
                            <span className="font-medium">{notes}</span>
                          </div>
                        )}
                      </div>
                    </div>

                  </div>
                </div>

                {unanswered && (
                  <div role="alert" className="bg-red-50 border-2 border-red-200 rounded-xl p-4 text-left">
                    <p className="font-semibold text-red-800">We could not confirm your booking</p>
                    <p className="text-sm text-gray-700 mt-2">
                      We did not get an answer from the server, so your request may or may not have been received. To avoid booking twice, please check with us on{' '}
                      <a className="underline" href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">WhatsApp</a> before booking again.
                    </p>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row justify-between gap-3 sm:gap-0 mt-6 sm:mt-8">
                  <button className="btn btn-outline order-2 sm:order-1" onClick={goBack}>Back</button>
                  <button className="btn order-1 sm:order-2" onClick={handleSubmit} disabled={submitting || unanswered}>
                    {submitting ? 'Submitting...' : 'Confirm Booking'}
                  </button>
                </div>
              </div>
            )}
            </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Booking;


