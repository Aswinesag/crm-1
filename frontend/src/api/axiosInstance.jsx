import axios from 'axios';
import { isCurrentSessionFailure } from './sessionRecovery.js';

const axiosInstance = axios.create({
  baseURL: "http://localhost:5002/api",
  //baseURL: "https://crmsmie.smiv.in/api",
  withCredentials: true, 
});

axiosInstance.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

axiosInstance.interceptors.response.use((response) => response, (error) => {
  if (!String(error.config?.url || '').includes('/auth/login') && isCurrentSessionFailure(error, localStorage.getItem('token'))) {
    window.dispatchEvent(new Event('crm-session-expired'));
  }
  return Promise.reject(error);
});

export default axiosInstance;

