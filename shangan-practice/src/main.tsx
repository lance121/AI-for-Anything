import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { seedShowcaseDemoData } from './lib/showcase-demo-data'
import { AppDataProvider } from './context/AppDataContext'
import './index.css'

seedShowcaseDemoData()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <AppDataProvider>
        <App />
      </AppDataProvider>
    </HashRouter>
  </React.StrictMode>,
)
