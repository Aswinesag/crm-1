import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { BrowserRouter } from 'react-router-dom'
import { Provider } from 'react-redux'
import store from './redux/store.jsx'
import { PermissionProvider } from './permissions/PermissionContext.jsx'
// import ErrorBoundary from './components/ErrorBoundary.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Provider store={store}>
        {/* <ErrorBoundary> */}
          <PermissionProvider><App /></PermissionProvider>
        {/* </ErrorBoundary> */}
      </Provider>
    </BrowserRouter>
  </StrictMode>,
)
