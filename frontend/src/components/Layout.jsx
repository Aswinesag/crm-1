import React, { useEffect, useLayoutEffect, useState } from "react";
import Sidebar from "./Sidebar.jsx";
import { Outlet } from "react-router-dom";
import Navbar from "./Navbar.jsx";
import axiosInstance from "../api/axiosInstance.jsx";
import { useDispatch } from "react-redux";
import { setLogs } from "../redux/logSclice.jsx";
import { fetchEngineersWithTaskCount, fetchLeads } from "../api/fetchdata.jsx";
import { clearCompanyDetail, getAllDeletedLeads, setEngineerTaskCounts, setLeads } from "../redux/leadSlice.jsx";
import { setUsers } from "../redux/userSlice.jsx";
import { fetchRemindersApi } from "../api/fetchdata.jsx";
import { setRemainders } from "../redux/remainderSlice.jsx";
import RouteBoundary from "../permissions/RouteBoundary.jsx";
import { usePermissions } from "../permissions/usePermissions.js";
import { preloadAuthorizedData } from "../permissions/preload.js";
// import {initSockets} from "../api/socketIO.jsx";
// import { useSelector } from 'react-redux'
// import { io } from 'socket.io-client'
// import { deleteUser, postUser, putUser, setOnlineStatus, setUsers } from '../redux/userSlice.jsx'
// import { setLeads } from '../redux/leadSlice.jsx'

const Layout = () => {
  const dispatch = useDispatch();
  const { status, can, snapshot, userId, token } = usePermissions();
  const resourceKey = JSON.stringify([userId, token, status, snapshot?.role?.key, snapshot?.configurationVersion]);

  const [menuOpen, setMenuOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(true);

  // const me = useSelector((state) => state.users.currentUser)

  // useEffect(()=>{
  //   if(!me?._id) return;
  //   const userSocket = io('http://localhost:5000/user',{query: {userId: me?._id},withCredentials: true})

  //   userSocket.on('connect_error', (error) => {
  //     console.error('Socket connection failed:', error)
  //   })
  //   userSocket.on('connect', () => {
  //     console.log('Socket connected successfully with userId:', me._id)
  //   })
  //   userSocket.on('status_update',(data)=> {
  //     console.log(`your status: ${data}`)
  //   })
  //   userSocket.on('user_online',(data)=>{
  //     console.log(`user came online : ${data.userId}`)
  //     dispatch(setOnlineStatus({userId: data.userId,status: 'Online'}))
  //   })
  //   userSocket.on('user_offline',(data)=>{
  //     console.log(`user went offline : ${data.userId}`)
  //     dispatch(setOnlineStatus({userId: data.userId,status: 'Offline'}))
  //   })
  //   userSocket.on('user_created',(newUser)=>{
  //     console.log(`new user created : ${newUser}`)
  //     dispatch(postUser({data: newUser}))
  //   })
  //   userSocket.on('user_updated',(updatedUser)=>{
  //     console.log(`user updated : ${updatedUser}`)
  //     dispatch(putUser({data: updatedUser}))
  //   })
  //   userSocket.on('user_deleted',(data)=>{
  //     console.log(`user deleted : ${data.userId}`)
  //     dispatch(deleteUser({ data: {_id : data.userId} }))
  //   })
  //   userSocket.on('disconnect',(reason)=>{
  //     console.log(`user socket disconnected : ${reason}`)
  //     dispatch(setOnlineStatus({userId: me?._id,status: 'Offline'}))
  //   })
  //   return () => {
  //     userSocket.disconnect()
  //   }
  // },[me?._id,dispatch])

  // useEffect(()=>{
  // const logSocket = io('http://localhost:5000/log',{withCredentials: true})
  // const leadsSocket = io('http://localhost:5000/lead',{withCredentials: true})
  // logSocket.on('update',(logs)=> {
  //   dispatch(setLogs(logs))
  // })
  // leadsSocket.on('update',(leads)=> {
  //   dispatch(setLeads(leads))
  // })
  // return () => {
  //   logSocket.disconnect()
  //   leadsSocket.disconnect()
  // }
  // },[])

  // Clear cached Lead data before paint whenever identity or effective
  // permissions change; old preloads are ignored by their cleanup guard.
  useLayoutEffect(() => {
    dispatch(setLeads([]));
    dispatch(getAllDeletedLeads([]));
    dispatch(clearCompanyDetail());
    dispatch(setEngineerTaskCounts([]));
  }, [dispatch, resourceKey]);

  useEffect(() => {
    if (status !== 'ready') return;
    let active = true;
    void preloadAuthorizedData({
      can, accessProfile: snapshot?.accessProfile || 'established', isActive: () => active,
      requests: {
        leads: fetchLeads,
        engineers: fetchEngineersWithTaskCount,
        reminders: fetchRemindersApi,
        users: async () => (await axiosInstance.get('/users')).data.data,
      },
      onData: {
        leads: (value) => dispatch(setLeads(value)),
        engineers: (value) => dispatch(setEngineerTaskCounts(value)),
        reminders: (value) => dispatch(setRemainders(value)),
        users: (value) => dispatch(setUsers(value)),
      },
      onError: (key, error) => console.error(`Failed to load ${key}:`, error.message),
    });
    const fetchActivityLogs = async()=> {
      if (snapshot?.accessProfile === 'personal' || !can('audit_log', 'view')) return;
      try{
        const {data} = await axiosInstance.get('/logs')
        if (active) dispatch(setLogs(data.data))
      }catch(err){
        console.log(`Fetching logs error : ${err.message}`)
      }
    }
    fetchActivityLogs()
    return () => { active = false; };
  }, [dispatch, status, can, snapshot?.accessProfile, resourceKey]);

  if (status !== 'ready') return <main className="p-4"><RouteBoundary>{null}</RouteBoundary></main>;

  return (
    <div className="flex w-full h-screen overflow-hidden">
      <Sidebar menuOpen={menuOpen} setMenuOpen={setMenuOpen} sidebarExpanded={sidebarExpanded}      setSidebarExpanded={setSidebarExpanded}/>

      <div className="flex flex-col flex-1">
        <Navbar menuOpen={menuOpen} setMenuOpen={setMenuOpen} />

        <main className="flex-1 p-4 bg-gray-100 overflow-auto">
          <RouteBoundary key={resourceKey}><Outlet /></RouteBoundary>
        </main>
      </div>
    </div>
  );
};

export default Layout;
