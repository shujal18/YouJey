import React from 'react';
import HomeLayout from './screens/HomeLayout';

// YouJey is account-free: the app always opens straight into the home feed.
// There is no login screen, registration or authentication gate.
export default function App() {
  return <HomeLayout />;
}
