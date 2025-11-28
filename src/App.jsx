import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { 
  ComposedChart, 
  Line, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  Legend, 
  ResponsiveContainer,
  ReferenceLine
} from 'recharts';
import { 
  DollarSign, 
  TrendingUp, 
  Wallet, 
  CreditCard, 
  PieChart,
  Save,
  Activity,
  Loader2
} from 'lucide-react';

// --- Firebase Imports ---
// Assuming these imports are available in the React environment
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, doc, setDoc, onSnapshot } from 'firebase/firestore';

// Debounce utility function
const debounce = (func, delay) => {
  let timeoutId;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => func.apply(this, args), delay);
  };
};

const AssetAnalyticsApp = () => {
  // --- State for Data and Persistence ---
  const [db, setDb] = useState(null);
  const [userId, setUserId] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  
  // Helper to generate the initial 12 months starting Sept 2025
  const generateInitialData = () => {
    const months = [];
    const startDate = new Date(2025, 8, 1); // Month is 0-indexed, 8 is September

    for (let i = 0; i < 12; i++) {
      const currentDate = new Date(startDate.getFullYear(), startDate.getMonth() + i, 1);
      months.push({
        id: i,
        monthLabel: currentDate.toLocaleString('default', { month: 'short', year: '2-digit' }),
        fullLabel: currentDate.toLocaleString('default', { month: 'long', year: 'numeric' }),
        savings: 0,
        spending: 0,
        investment: 0,
      });
    }
    return months;
  };

  const [data, setData] = useState(generateInitialData());

  // --- Firebase Initialization and Authentication ---
  useEffect(() => {
    try {
      if (typeof __firebase_config === 'undefined' || typeof __app_id === 'undefined') {
        console.error("Firebase global variables are missing.");
        setIsLoading(false);
        return;
      }

      const firebaseConfig = JSON.parse(__firebase_config);
      const app = initializeApp(firebaseConfig);
      
      const firestoreDb = getFirestore(app);
      const firebaseAuth = getAuth(app);
      
      // Optional: setLogLevel('debug'); 

      setDb(firestoreDb);
      
      const authToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;
      
      // Sign in or sign in anonymously
      (authToken 
        ? signInWithCustomToken(firebaseAuth, authToken) 
        : signInAnonymously(firebaseAuth)
      ).then(userCredential => {
        setUserId(userCredential.user.uid);
      }).catch(error => {
        console.error("Firebase Auth Error, using anonymous UUID:", error);
        // Fallback for security errors (though security rules will likely block write)
        setUserId(crypto.randomUUID()); 
      });

    } catch (error) {
      console.error("Firebase Setup Error:", error);
      setIsLoading(false);
    }
  }, []);

  // --- Data Loading (onSnapshot Listener) ---
  useEffect(() => {
    // Wait until DB and Auth are ready
    if (!db || !userId) return; 

    // Private data path: /artifacts/{appId}/users/{userId}/assetData/monthlyData
    const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
    const docPath = `artifacts/${appId}/users/${userId}/assetData/monthlyData`;
    const docRef = doc(db, docPath);

    // onSnapshot listener for real-time data
    const unsubscribe = onSnapshot(docRef, (docSnapshot) => {
      if (docSnapshot.exists()) {
        const savedData = docSnapshot.data().data;
        // Only update state if the loaded data is structurally different
        if (JSON.stringify(savedData) !== JSON.stringify(data)) {
            setData(savedData);
        }
      } 
      setIsLoading(false); // Data loaded (or confirmed empty)
    }, (error) => {
      console.error("Firestore listen error:", error);
      setIsLoading(false); // Stop loading on error
    });

    // Cleanup function
    return () => unsubscribe();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, userId]); 

  // --- Data Saving with Exponential Backoff ---
  const saveDataWithRetry = useCallback(async (dataToSave, retries = 3) => {
    if (!db || !userId) {
      console.warn("Database or User ID not ready for saving.");
      return;
    }
    
    const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
    const docPath = `artifacts/${appId}/users/${userId}/assetData/monthlyData`;
    const docRef = doc(db, docPath);

    for (let i = 0; i < retries; i++) {
      try {
        await setDoc(docRef, { data: dataToSave, lastUpdated: new Date() });
        return; // Success, exit loop
      } catch (error) {
        // Only log retry failures, not the initial error to the console
        // console.error(`Attempt ${i + 1} failed to save data.`, error);
        if (i === retries - 1) {
             console.error("Failed to save data after multiple retries.", error);
             return;
        }
        // Exponential backoff delay (1s, 2s, 4s, ...)
        await new Promise(resolve => setTimeout(resolve, Math.pow(2, i) * 1000));
      }
    }
  }, [db, userId]);

  // Debounced save function (to avoid excessive writes)
  const debouncedSave = useMemo(() => debounce(saveDataWithRetry, 500), [saveDataWithRetry]);

  // --- Auto-save Trigger Effect ---
  useEffect(() => {
    // Only save if DB/Auth is ready and we have data
    if (db && userId && data.length > 0) {
      debouncedSave(data);
    }
  }, [data, db, userId, debouncedSave]); // Triggered whenever 'data' changes


  // Handle input changes (this is what triggers the state change, and thus the auto-save)
  const handleInputChange = (id, field, value) => {
    const newData = [...data];
    // Ensure value is treated as a number, defaulting to 0 if input is empty
    const numericValue = value === '' ? 0 : parseFloat(value);
    newData[id] = { ...newData[id], [field]: numericValue };
    setData(newData);
  };

  // Calculate derived data for the chart (Net Savings)
  const chartData = useMemo(() => {
    return data.map(item => ({
      ...item,
      netSavings: item.savings - item.spending
    }));
  }, [data]);

  // Calculate Summary Metrics
  const summary = useMemo(() => {
    const totalSavings = data.reduce((acc, curr) => acc + curr.savings, 0);
    const totalSpending = data.reduce((acc, curr) => acc + curr.spending, 0);
    const netSavings = totalSavings - totalSpending;
    const currentInvestment = data[data.length - 1]?.investment || 0; // Safe access
    
    return { totalSavings, totalSpending, netSavings, currentInvestment };
  }, [data]);

  const formatCurrency = (val) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    }).format(val);
  };
  
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center p-6 bg-white rounded-xl shadow-lg">
          <Loader2 className="w-8 h-8 text-blue-500 animate-spin mb-3" />
          <p className="text-lg font-medium text-slate-700">Loading your Asset Data...</p>
          <p className="text-sm text-slate-400 mt-1">Establishing secure connection.</p>
        </div>
      </div>
    );
  }


  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 font-sans">
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-slate-200 sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="bg-blue-600 p-2 rounded-lg">
              <Activity className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-xl font-bold text-slate-800">AssetFlow Analytics</h1>
          </div>
          <div className="text-sm text-slate-500 hidden sm:block">
            User ID: <span className="font-mono text-xs bg-slate-100 p-1 rounded">{userId}</span>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-8 space-y-8">
        
        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <SummaryCard 
            title="Total Savings Input" 
            value={summary.totalSavings} 
            icon={Wallet} 
            color="text-emerald-600" 
            bgColor="bg-emerald-50"
          />
          <SummaryCard 
            title="Total Spending" 
            value={summary.totalSpending} 
            icon={CreditCard} 
            color="text-rose-600" 
            bgColor="bg-rose-50"
          />
          <SummaryCard 
            title="Net Savings (Cash Flow)" 
            value={summary.netSavings} 
            icon={Save} 
            color="text-blue-600" 
            bgColor="bg-blue-50"
            subtext="Savings - Spending"
          />
          <SummaryCard 
            title="Latest Investment Value" 
            value={summary.currentInvestment} 
            icon={TrendingUp} 
            color="text-purple-600" 
            bgColor="bg-purple-50"
            subtext={`As of ${data[data.length - 1]?.monthLabel || 'N/A'}`}
          />
        </div>

        {/* Visualization Section */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <h2 className="text-lg font-semibold mb-6 flex items-center gap-2">
            <PieChart className="w-5 h-5 text-slate-500" />
            Performance Visualization
          </h2>
          <div className="h-[400px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 20, right: 20, bottom: 20, left: 20 }}>
                <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false} />
                <XAxis 
                  dataKey="monthLabel" 
                  stroke="#64748b" 
                  tick={{fontSize: 12}}
                  tickLine={false}
                  axisLine={false}
                  dy={10}
                />
                <YAxis 
                  yAxisId="left" 
                  stroke="#64748b" 
                  tick={{fontSize: 12}} 
                  tickFormatter={(val) => `$${val/1000}k`}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis 
                  yAxisId="right" 
                  orientation="right" 
                  stroke="#94a3b8" 
                  tick={{fontSize: 12}}
                  tickFormatter={(val) => `$${val/1000}k`}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip 
                  contentStyle={{ backgroundColor: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                  formatter={(value, name) => [formatCurrency(value), name === 'netSavings' ? 'Net Savings' : name === 'investment' ? 'Total Investment' : name]}
                />
                <Legend wrapperStyle={{ paddingTop: '20px' }} />
                <ReferenceLine y={0} yAxisId="left" stroke="#cbd5e1" />
                
                {/* Net Savings Bar */}
                <Bar 
                  yAxisId="left"
                  dataKey="netSavings" 
                  name="Net Savings (Sv - Sp)" 
                  fill="#3b82f6" 
                  radius={[4, 4, 0, 0]}
                  barSize={40}
                />
                
                {/* Investment Line */}
                <Line 
                  yAxisId="right"
                  type="monotone" 
                  dataKey="investment" 
                  name="Total Investment Value" 
                  stroke="#8b5cf6" 
                  strokeWidth={3}
                  dot={{ r: 4, fill: '#8b5cf6', strokeWidth: 2, stroke: '#fff' }}
                  activeDot={{ r: 6 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Data Entry Table */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="p-6 border-b border-slate-100 bg-slate-50/50">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <DollarSign className="w-5 h-5 text-slate-500" />
              Monthly Data Entry
            </h2>
            <p className="text-sm text-slate-500 mt-1">Enter your monthly figures below. Data is <span className="font-semibold text-emerald-600">auto-saved</span>.</p>
          </div>
          
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-sm border-b border-slate-200">
                  <th className="py-4 px-6 font-medium w-1/4">Month</th>
                  <th className="py-4 px-6 font-medium text-emerald-700">Saving ($)</th>
                  <th className="py-4 px-6 font-medium text-rose-700">Spending ($)</th>
                  <th className="py-4 px-6 font-medium text-purple-700">Investment Total ($)</th>
                  <th className="py-4 px-6 font-medium text-blue-700 bg-slate-100">Result: Net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 px-6 text-slate-700 font-medium">
                      {row.fullLabel}
                    </td>
                    <td className="py-3 px-6">
                      <input
                        type="number"
                        min="0"
                        className="w-full max-w-[140px] px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 transition-all text-slate-700"
                        placeholder="0"
                        value={row.savings || ''}
                        onChange={(e) => handleInputChange(row.id, 'savings', e.target.value)}
                      />
                    </td>
                    <td className="py-3 px-6">
                      <input
                        type="number"
                        min="0"
                        className="w-full max-w-[140px] px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500/50 focus:border-rose-500 transition-all text-slate-700"
                        placeholder="0"
                        value={row.spending || ''}
                        onChange={(e) => handleInputChange(row.id, 'spending', e.target.value)}
                      />
                    </td>
                    <td className="py-3 px-6">
                      <input
                        type="number"
                        min="0"
                        className="w-full max-w-[140px] px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500/50 focus:border-purple-500 transition-all text-slate-700"
                        placeholder="0"
                        value={row.investment || ''}
                        onChange={(e) => handleInputChange(row.id, 'investment', e.target.value)}
                      />
                    </td>
                    <td className="py-3 px-6 bg-slate-50/50 font-mono text-sm">
                      <span className={(row.savings - row.spending) >= 0 ? 'text-blue-600' : 'text-rose-500'}>
                        {((row.savings - row.spending) > 0 ? '+' : '')}
                        {formatCurrency(row.savings - row.spending)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

      </main>
    </div>
  );
};

// Sub-component for summary cards
const SummaryCard = ({ title, value, icon: Icon, color, bgColor, subtext }) => {
  return (
    <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 flex items-start justify-between">
      <div>
        <p className="text-slate-500 text-sm font-medium mb-1">{title}</p>
        <h3 className="text-2xl font-bold text-slate-800">
          {new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value)}
        </h3>
        {subtext && <p className="text-xs text-slate-400 mt-1">{subtext}</p>}
      </div>
      <div className={`p-3 rounded-lg ${bgColor}`}>
        <Icon className={`w-6 h-6 ${color}`} />
      </div>
    </div>
  );
};

export default AssetAnalyticsApp;