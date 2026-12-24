import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useDispatch } from 'react-redux'
import axiosInstance from '../api/axiosInstance.jsx'
import { postLogin } from '../redux/userSlice.jsx'
import toast from 'react-hot-toast'
import { FiEye, FiEyeOff } from "react-icons/fi" // ✅ added icons
import logo3 from '../assets/cloudrion-wordmark.png'

const Login = () => {

  const dispatch = useDispatch()
  const navigate = useNavigate()

  const [oldUser, setOldUser] = useState({ email: "", password: "" })
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false) // ✅ new state

  const handleLogin = async (oldUser) => {
    setLoading(true)
    try {
      const { data } = await axiosInstance.post('/auth/login', oldUser, { withCredentials: true })
      localStorage.setItem("token", data.token)
      dispatch(postLogin(data))
      toast.success(data.message)

      navigate('/', { replace: true })

    } catch (err) {
      if (err.response && err.response.data && err.response.data.message) {
        toast.error(err.response.data.message)
      } else {
        toast.error('Something went wrong')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen grid md:grid-cols-2">

      {/* ================= LEFT SIDE ================= */}
      <div className="hidden md:flex flex-col justify-center items-center bg-gradient-to-br from-orange-300 via-orange-400 to-amber-400 text-orange-950 p-10">

        <img
          src={logo3}
          alt="logo"
          className="h-20 object-contain mb-6"
        />

        <h1 className="text-4xl font-bold mb-4 text-center">
          Welcome Back 👋
        </h1>

        <p className="text-lg text-center max-w-md opacity-90">
          Manage your CRM, leads, quotations and delivery operations in a smarter and faster way.
        </p>

        <div className="w-80 mt-10">
          <svg viewBox="0 0 320 240" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-auto">
            <circle cx="160" cy="120" r="100" fill="rgba(255,255,255,0.15)"/>
            <circle cx="160" cy="120" r="70" fill="rgba(255,255,255,0.1)"/>
            <rect x="60" y="50" width="200" height="140" rx="8" fill="white" fillOpacity="0.95"/>
            <rect x="60" y="50" width="200" height="30" rx="8" fill="#F97316"/>
            <rect x="60" y="70" width="200" height="10" fill="#F97316"/>
            <circle cx="75" cy="65" r="4" fill="white" fillOpacity="0.7"/>
            <circle cx="90" cy="65" r="4" fill="white" fillOpacity="0.5"/>
            <circle cx="105" cy="65" r="4" fill="white" fillOpacity="0.3"/>
            <path d="M75 110 L100 95 L125 105 L150 85 L175 100 L200 75 L225 90 L245 70" stroke="#F97316" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
            <path d="M75 110 L100 95 L125 105 L150 85 L175 100 L200 75 L225 90 L245 70 L245 130 L75 130 Z" fill="#F97316" fillOpacity="0.15"/>
            <rect x="80" y="115" width="12" height="15" rx="2" fill="#F97316" fillOpacity="0.8"/>
            <rect x="100" y="108" width="12" height="22" rx="2" fill="#F97316" fillOpacity="0.8"/>
            <rect x="120" y="100" width="12" height="30" rx="2" fill="#F97316" fillOpacity="0.8"/>
            <rect x="140" y="105" width="12" height="25" rx="2" fill="#F97316" fillOpacity="0.8"/>
            <rect x="160" y="95" width="12" height="35" rx="2" fill="#F97316" fillOpacity="0.8"/>
            <rect x="180" y="88" width="12" height="42" rx="2" fill="#F97316" fillOpacity="0.8"/>
            <rect x="200" y="92" width="12" height="38" rx="2" fill="#F97316" fillOpacity="0.8"/>
            <rect x="220" y="85" width="12" height="45" rx="2" fill="#F97316" fillOpacity="0.8"/>
            <rect x="200" y="55" width="8" height="20" rx="2" fill="white" fillOpacity="0.6"/>
            <rect x="215" y="55" width="8" height="20" rx="2" fill="white" fillOpacity="0.6"/>
            <rect x="230" y="55" width="8" height="20" rx="2" fill="white" fillOpacity="0.6"/>
            <circle cx="50" cy="70" r="6" fill="white" fillOpacity="0.2"/>
            <circle cx="270" cy="160" r="8" fill="white" fillOpacity="0.15"/>
            <circle cx="45" cy="160" r="4" fill="white" fillOpacity="0.25"/>
          </svg>
        </div>

        <div className="mt-8 bg-white/30 backdrop-blur-md rounded-xl p-5 shadow-lg w-full max-w-sm text-center">
          <h3 className="text-lg font-semibold mb-2">All-in-One CRM</h3>
          <p className="text-sm opacity-90">
            Track leads, manage deals and monitor your business growth easily.
          </p>
        </div>

      </div>

      {/* ================= RIGHT SIDE ================= */}
      <div className="flex items-center justify-center bg-gray-50 px-5">

        <div className="w-full max-w-md bg-white p-8 rounded-xl shadow-lg">

          <h2 className="text-3xl font-bold text-center text-orange-700 mb-6">
            Login
          </h2>

          <div className="flex flex-col gap-4">

            {/* Email */}
            <div>
              <label htmlFor="login-email" className="text-gray-700 font-medium">Email</label>
              <input
                id="login-email"
                type="email"
                placeholder="Enter your email"
                value={oldUser.email}
                onChange={(e) => setOldUser({ ...oldUser, email: e.target.value })}
                className="w-full mt-1 px-4 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-orange-300"
              />
            </div>

            {/* Password */}
            <div>
              <label htmlFor="login-password" className="text-gray-700 font-medium">Password</label>

              <div className="relative mt-1">
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"} // ✅ dynamic type
                  placeholder="Enter your password"
                  value={oldUser.password}
                  onChange={(e) => setOldUser({ ...oldUser, password: e.target.value })}
                  className="w-full px-4 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-orange-300 pr-12"
                />

                {/* Eye Icon */}
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-controls="login-password"
                  aria-pressed={showPassword}
                  className="absolute right-0 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-md text-gray-600 hover:text-orange-700"
                >
                  {showPassword ? <FiEyeOff size={20} /> : <FiEye size={20} />}
                </button>
              </div>
            </div>

            {/* Forgot Password */}
            <div className="text-right">
              <Link to="/forgot-password" className="text-sm text-orange-700 hover:underline">
                Forgot Password?
              </Link>
            </div>

            {/* Button */}
            <button
              onClick={() => !loading && handleLogin(oldUser)}
              disabled={loading}
              className={`w-full py-3 rounded-md text-white font-semibold transition 
                ${loading ? 'bg-orange-800 cursor-not-allowed' : 'bg-orange-700 hover:bg-orange-800'}`}
            >
              {loading ? "Logging..." : "Login"}
            </button>

            {/* Register */}
            <p className="text-center text-sm text-gray-600">
              Don't have an account?{" "}
              <Link to="/register" className="text-orange-700 font-medium hover:underline">
                Register
              </Link>
            </p>

          </div>
        </div>

      </div>

    </div>
  )
}

export default Login
