import React, { useState, useEffect } from 'react';
import { toast } from 'react-toastify';
import api, { INQUIRY_LIMIT } from '../services/api';

const LOAD_ERRORS = {
  0: 'Could not connect. Please try again.',
  401: 'Your session has expired. Please sign in again.',
  403: 'You do not have admin access.',
};
export const loadError = (error) => LOAD_ERRORS[error?.response?.status] || 'Failed to load inquiries';

// Customer text is rendered as React text nodes only, never as HTML.
export const InquiriesList = ({ loading, error, messages }) => {
  if (loading) {
    return (
      <div className="flex items-center justify-center p-8">
        <div role="status" aria-label="Loading inquiries" className="w-8 h-8 border-4 border-secondary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="sm:p-6">
      <h2 className="text-2xl font-bold text-primary mb-4">Inquiries</h2>
      {messages.length >= INQUIRY_LIMIT && (
        <p className="mb-4 text-sm text-gray-600">Only the newest {INQUIRY_LIMIT} inquiries are shown. Older ones may exist.</p>
      )}
      {error ? (
        <div role="alert" className="bg-white rounded-lg shadow text-center py-8 px-4 text-red-600">{error}</div>
      ) : messages.length === 0 ? (
        <div className="bg-white rounded-lg shadow text-center py-8 text-gray-500">No inquiries found</div>
      ) : (
        <ul className="bg-white rounded-lg shadow divide-y divide-gray-200">
          {messages.map((m) => (
            <li key={m.id} className="px-4 sm:px-6 py-4 break-words">
              <div className="text-xs text-gray-500">{new Date(m.created_at).toLocaleString()}</div>
              <div className="text-sm font-medium text-gray-900">{m.name}</div>
              <div className="text-xs text-gray-500">{m.email}</div>
              {m.phone && <div className="text-xs text-gray-500">{m.phone}</div>}
              {m.service_type && <div className="mt-2 text-sm font-semibold text-gray-800">{m.service_type}</div>}
              <p className="mt-2 text-sm text-gray-700 whitespace-pre-wrap">{m.message}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const InquiriesManagement = () => {
  const [state, setState] = useState({ loading: true, error: null, messages: [] });

  useEffect(() => {
    api
      .get('/api/contact-messages')
      .then((response) => setState({ loading: false, error: null, messages: response.data.messages }))
      .catch((error) => {
        console.error('Error fetching inquiries:', error);
        const message = loadError(error);
        toast.error(message);
        setState({ loading: false, error: message, messages: [] });
      });
  }, []);

  return <InquiriesList {...state} />;
};

export default InquiriesManagement;
