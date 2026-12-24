import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import axiosInstance from '../api/axiosInstance.jsx'
import toast, {} from 'react-hot-toast'
const ForgotPassword = () => {

  const [loading,setLoading] = useState(false)

  const navigate = useNavigate()

  const [email,setEmail] = useState('')

  const handleSendEmail = async (email) =>{
    setLoading(true)
    try{
      const {data} = await axiosInstance.post('/auth/forgot-password',{email})
      toast.success(data.message)
      navigate('/login')
    }catch(err){
      if(err.response && err.response.data && err.response.data.message){
        toast.error(err.response.data.message)
      }else{
        toast.error('Something went wrong')
      }
    }finally{
      setLoading(false)
    }
  }

  return (
    <div className="bg-gray-200 bg-opacity-30 fixed inset-0 flex items-center justify-center z-50">

      <div className="bg-white w-md rounded-xl p-7 shadow-lg mx-3">

        <h1 className="text-3xl font-bold text-orange-700 text-center">Forgot Password</h1>

        <div className="mt-5 flex flex-col gap-3">

            <div className="flex flex-col gap-2">
                <label htmlFor="recovery-email" className="text-gray-950 text-lg">Email</label>
                <input
                  id="recovery-email"
                  type="email"
                  value={email}
                  onChange={(e)=>setEmail(e.target.value)}
                  className="border border-gray-300 rounded-md px-3 py-2 hover:border-orange-500 outline-none"
                  placeholder="Enter your email"
                />
            </div>

            <button 
              className={`bg-orange-700 text-white p-3 rounded-md mt-5 font-semibold text-lg ${loading ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-orange-800'}`}
              type='button'
              onClick={()=>!loading && handleSendEmail(email)}
            >
              {loading ? "Loading..." : <>Send Email</>}
            </button>

            <div className='text-end mt-3'>
                <Link to='/login' className='text-orange-700 cursor-pointer hover:underline'>Have an account, SignIn!</Link>
            </div>  

        </div>
      </div>
    </div>
  )
}

export default ForgotPassword
