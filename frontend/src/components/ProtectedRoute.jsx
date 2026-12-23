// src/components/ProtectedRoute.jsx
import React from "react";
// Authentication is enforced by App and every nested page is checked by
// RouteBoundary. Legacy allowedRoles props no longer make access decisions.
const ProtectedRoute = ({ children }) => children;

export default ProtectedRoute;
