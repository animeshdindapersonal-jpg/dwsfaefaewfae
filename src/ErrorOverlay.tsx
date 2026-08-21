import React, { useEffect, useState } from 'react';

export const ErrorOverlay = () => {
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    const handleErr = (e: ErrorEvent) => setErrors(prev => [...prev, e.message]);
    const handleRej = (e: PromiseRejectionEvent) => setErrors(prev => [...prev, String(e.reason)]);
    window.addEventListener('error', handleErr);
    window.addEventListener('unhandledrejection', handleRej);
    return () => {
      window.removeEventListener('error', handleErr);
      window.removeEventListener('unhandledrejection', handleRej);
    };
  }, []);

  if (errors.length === 0) return null;
  return (
    <div className="absolute top-0 left-0 z-[9999] bg-red-900/80 p-4 text-white max-h-screen overflow-auto">
      {errors.map((e, i) => <div key={i}>{e}</div>)}
    </div>
  );
};
