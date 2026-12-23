// socket.js
import { io } from "socket.io-client";
import axiosInstance from './axiosInstance.jsx';
import { createSocketRecovery } from './socketRecovery.js';

let socket;
let recovery;

export const initSocket = () => {
  disconnectSocket();
  const connection = io("http://localhost:5002", {
  // socket = io("https://crmsmie.smiv.in", {
    auth: (callback) => callback({ token: localStorage.getItem("token") }),
  });
  socket = connection;
  const currentRecovery = createSocketRecovery({
    connection,
    isCurrent: () => socket === connection,
    getToken: () => localStorage.getItem('token'),
    verify: () => axiosInstance.get('/auth/me', { timeout: 5000 }),
    notify: (name) => window.dispatchEvent(new Event(name)),
  });
  recovery = currentRecovery;
  connection.on("connect", () => {
    console.log("Connected to socket server with ID:", connection.id);
    window.dispatchEvent(new Event('crm-authorization-recovered'));
  });
  connection.on("disconnect", (reason) => {
    if (reason === "io server disconnect") void currentRecovery.check();
  });
  connection.on("connect_error", (error) => {
    if (error.message === "Authentication required" || error.message === "Authorization service unavailable") void currentRecovery.check();
  });
  return connection;
};

export const getSocket = () => socket;
export const disconnectSocket = () => { recovery?.dispose(); recovery = undefined; const previous = socket; socket = undefined; previous?.disconnect(); };
