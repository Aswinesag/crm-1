import { combineReducers, configureStore } from '@reduxjs/toolkit'
import userReducer from './userSlice.jsx'
import leadReducer from './leadSlice.jsx'
import logReducer from './logSclice.jsx'
import remainderReducer from './remainderSlice.jsx'
// import socketMiddleware from './socketMiddleware.jsx'

const appReducer = combineReducers({
        users: userReducer,
        leads: leadReducer,
        logs: logReducer ,
        remainders: remainderReducer,
});
const store = configureStore({
    reducer: (state, action) => appReducer(action.type === 'users/getLogout' ? undefined : state, action),
    // middleware: (getDefaultMiddleware) => 
    //     getDefaultMiddleware().concat(socketMiddleware)
})

export default store;
