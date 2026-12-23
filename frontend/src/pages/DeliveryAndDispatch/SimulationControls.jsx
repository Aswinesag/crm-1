import React from 'react';
import { FiPause, FiPlay } from 'react-icons/fi';

export default function SimulationControls({ running, allowed, onStart, onStop }) {
  if (!allowed) return null;
  return running ? (
    <button onClick={onStop} className="flex gap-2 bg-red-600 px-3 py-2 rounded-md text-white items-center font-medium cursor-pointer" title="Stop shipment simulation">
      <FiPause /><span className="hidden xl:inline">Stop Simulation</span>
    </button>
  ) : (
    <button onClick={onStart} className="flex gap-2 bg-green-600 px-3 py-2 rounded-md text-white items-center font-medium cursor-pointer" title="Start shipment simulation">
      <FiPlay /><span className="hidden xl:inline">Start Simulation</span>
    </button>
  );
}
