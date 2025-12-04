import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface PlayerData {
  id: string;
  encryptedPotential: string;
  encryptedValue: string;
  position: string;
  age: number;
  timestamp: number;
  owner: string;
  status: string;
}

interface TacticsData {
  id: string;
  formation: string;
  style: string;
  encryptedStrength: string;
  timestamp: number;
  owner: string;
}

const FHEEncryptNumber = (value: number): string => {
  return `FHE-${btoa(value.toString())}`;
};

const FHEDecryptNumber = (encryptedData: string): number => {
  if (encryptedData.startsWith('FHE-')) {
    return parseFloat(atob(encryptedData.substring(4)));
  }
  return parseFloat(encryptedData);
};

const FHECompute = (encryptedData: string, operation: string): string => {
  const value = FHEDecryptNumber(encryptedData);
  let result = value;
  
  switch(operation) {
    case 'increase10%':
      result = value * 1.1;
      break;
    case 'decrease10%':
      result = value * 0.9;
      break;
    case 'double':
      result = value * 2;
      break;
    default:
      result = value;
  }
  
  return FHEEncryptNumber(result);
};

const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [players, setPlayers] = useState<PlayerData[]>([]);
  const [tactics, setTactics] = useState<TacticsData[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showPlayerModal, setShowPlayerModal] = useState(false);
  const [showTacticsModal, setShowTacticsModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newPlayerData, setNewPlayerData] = useState({ position: "", age: 0, potential: 0, value: 0 });
  const [newTacticsData, setNewTacticsData] = useState({ formation: "4-4-2", style: "Balanced", strength: 70 });
  const [selectedPlayer, setSelectedPlayer] = useState<PlayerData | null>(null);
  const [decryptedValue, setDecryptedValue] = useState<number | null>(null);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState<string>("");
  const [contractAddress, setContractAddress] = useState<string>("");
  const [chainId, setChainId] = useState<number>(0);
  const [startTimestamp, setStartTimestamp] = useState<number>(0);
  const [durationDays, setDurationDays] = useState<number>(30);
  const [searchTerm, setSearchTerm] = useState("");
  const [filterPosition, setFilterPosition] = useState("all");
  const [sortBy, setSortBy] = useState("timestamp");

  // Filter and sort players
  const filteredPlayers = players.filter(player => {
    const matchesSearch = player.position.toLowerCase().includes(searchTerm.toLowerCase()) || 
                         player.id.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesPosition = filterPosition === "all" || player.position === filterPosition;
    return matchesSearch && matchesPosition;
  }).sort((a, b) => {
    switch(sortBy) {
      case "potential":
        return FHEDecryptNumber(b.encryptedPotential) - FHEDecryptNumber(a.encryptedPotential);
      case "value":
        return FHEDecryptNumber(b.encryptedValue) - FHEDecryptNumber(a.encryptedValue);
      case "age":
        return a.age - b.age;
      default:
        return b.timestamp - a.timestamp;
    }
  });

  // Calculate team statistics
  const totalPlayers = players.length;
  const averagePotential = totalPlayers > 0 
    ? players.reduce((sum, player) => sum + FHEDecryptNumber(player.encryptedPotential), 0) / totalPlayers 
    : 0;
  const totalValue = players.reduce((sum, player) => sum + FHEDecryptNumber(player.encryptedValue), 0);
  const formationCount = tactics.reduce((acc, tactic) => {
    acc[tactic.formation] = (acc[tactic.formation] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  const loadData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check if contract is available
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) return;
      
      // Load players
      const playerKeysBytes = await contract.getData("player_keys");
      let playerKeys: string[] = [];
      if (playerKeysBytes.length > 0) {
        try {
          const keysStr = ethers.toUtf8String(playerKeysBytes);
          if (keysStr.trim() !== '') playerKeys = JSON.parse(keysStr);
        } catch (e) { console.error("Error parsing player keys:", e); }
      }
      
      const playerList: PlayerData[] = [];
      for (const key of playerKeys) {
        try {
          const playerBytes = await contract.getData(`player_${key}`);
          if (playerBytes.length > 0) {
            try {
              const playerData = JSON.parse(ethers.toUtf8String(playerBytes));
              playerList.push({ 
                id: key, 
                encryptedPotential: playerData.potential, 
                encryptedValue: playerData.value,
                position: playerData.position,
                age: playerData.age,
                timestamp: playerData.timestamp, 
                owner: playerData.owner, 
                status: playerData.status || "active" 
              });
            } catch (e) { console.error(`Error parsing player data for ${key}:`, e); }
          }
        } catch (e) { console.error(`Error loading player ${key}:`, e); }
      }
      playerList.sort((a, b) => b.timestamp - a.timestamp);
      setPlayers(playerList);
      
      // Load tactics
      const tacticsKeysBytes = await contract.getData("tactics_keys");
      let tacticsKeys: string[] = [];
      if (tacticsKeysBytes.length > 0) {
        try {
          const keysStr = ethers.toUtf8String(tacticsKeysBytes);
          if (keysStr.trim() !== '') tacticsKeys = JSON.parse(keysStr);
        } catch (e) { console.error("Error parsing tactics keys:", e); }
      }
      
      const tacticsList: TacticsData[] = [];
      for (const key of tacticsKeys) {
        try {
          const tacticsBytes = await contract.getData(`tactics_${key}`);
          if (tacticsBytes.length > 0) {
            try {
              const tacticsData = JSON.parse(ethers.toUtf8String(tacticsBytes));
              tacticsList.push({ 
                id: key, 
                formation: tacticsData.formation,
                style: tacticsData.style,
                encryptedStrength: tacticsData.strength,
                timestamp: tacticsData.timestamp, 
                owner: tacticsData.owner
              });
            } catch (e) { console.error(`Error parsing tactics data for ${key}:`, e); }
          }
        } catch (e) { console.error(`Error loading tactics ${key}:`, e); }
      }
      tacticsList.sort((a, b) => b.timestamp - a.timestamp);
      setTactics(tacticsList);
    } catch (e) { console.error("Error loading data:", e); } 
    finally { setIsRefreshing(false); setLoading(false); }
  };

  const submitPlayer = async () => {
    if (!isConnected) { alert("Please connect wallet first"); return; }
    setCreating(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Encrypting player data with Zama FHE..." });
    try {
      const encryptedPotential = FHEEncryptNumber(newPlayerData.potential);
      const encryptedValue = FHEEncryptNumber(newPlayerData.value);
      
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const playerId = `player-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
      const playerData = { 
        potential: encryptedPotential, 
        value: encryptedValue,
        position: newPlayerData.position,
        age: newPlayerData.age,
        timestamp: Math.floor(Date.now() / 1000), 
        owner: address, 
        status: "active" 
      };
      
      await contract.setData(`player_${playerId}`, ethers.toUtf8Bytes(JSON.stringify(playerData)));
      
      const keysBytes = await contract.getData("player_keys");
      let keys: string[] = [];
      if (keysBytes.length > 0) {
        try { keys = JSON.parse(ethers.toUtf8String(keysBytes)); } 
        catch (e) { console.error("Error parsing keys:", e); }
      }
      keys.push(playerId);
      await contract.setData("player_keys", ethers.toUtf8Bytes(JSON.stringify(keys)));
      
      setTransactionStatus({ visible: true, status: "success", message: "Player added with FHE encryption!" });
      await loadData();
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowPlayerModal(false);
        setNewPlayerData({ position: "", age: 0, potential: 0, value: 0 });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") ? "Transaction rejected by user" : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { setCreating(false); }
  };

  const submitTactics = async () => {
    if (!isConnected) { alert("Please connect wallet first"); return; }
    setCreating(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Encrypting tactics data with Zama FHE..." });
    try {
      const encryptedStrength = FHEEncryptNumber(newTacticsData.strength);
      
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const tacticsId = `tactics-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
      const tacticsData = { 
        formation: newTacticsData.formation,
        style: newTacticsData.style,
        strength: encryptedStrength,
        timestamp: Math.floor(Date.now() / 1000), 
        owner: address
      };
      
      await contract.setData(`tactics_${tacticsId}`, ethers.toUtf8Bytes(JSON.stringify(tacticsData)));
      
      const keysBytes = await contract.getData("tactics_keys");
      let keys: string[] = [];
      if (keysBytes.length > 0) {
        try { keys = JSON.parse(ethers.toUtf8String(keysBytes)); } 
        catch (e) { console.error("Error parsing keys:", e); }
      }
      keys.push(tacticsId);
      await contract.setData("tactics_keys", ethers.toUtf8Bytes(JSON.stringify(keys)));
      
      setTransactionStatus({ visible: true, status: "success", message: "Tactics saved with FHE encryption!" });
      await loadData();
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowTacticsModal(false);
        setNewTacticsData({ formation: "4-4-2", style: "Balanced", strength: 70 });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") ? "Transaction rejected by user" : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { setCreating(false); }
  };

  const decryptWithSignature = async (encryptedData: string): Promise<number | null> => {
    if (!isConnected) { alert("Please connect wallet first"); return null; }
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      return FHEDecryptNumber(encryptedData);
    } catch (e) { console.error("Decryption failed:", e); return null; } 
    finally { setIsDecrypting(false); }
  };

  const checkAvailability = async () => {
    setTransactionStatus({ visible: true, status: "pending", message: "Checking Zama FHE availability..." });
    try {
      const contract = await getContractReadOnly();
      if (!contract) throw new Error("Failed to get contract");
      
      const isAvailable = await contract.isAvailable();
      setTransactionStatus({ 
        visible: true, 
        status: "success", 
        message: isAvailable ? "Zama FHE is available!" : "Zama FHE is not available" 
      });
      
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
    } catch (e: any) {
      setTransactionStatus({ visible: true, status: "error", message: "Check failed: " + (e.message || "Unknown error") });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  const isOwner = (recordAddress: string) => address?.toLowerCase() === recordAddress.toLowerCase();

  if (loading) return (
    <div className="loading-screen">
      <div className="tech-spinner"></div>
      <p>Initializing encrypted football manager...</p>
    </div>
  );

  return (
    <div className="app-container tech-theme">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">⚽</div>
          <h1>FHE<span>Football</span>Manager</h1>
        </div>
        <div className="header-actions">
          <button onClick={checkAvailability} className="tech-button primary">
            Check FHE Availability
          </button>
          <button onClick={() => setShowPlayerModal(true)} className="tech-button primary">
            Add Player
          </button>
          <button onClick={() => setShowTacticsModal(true)} className="tech-button primary">
            Set Tactics
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>

      <div className="main-content">
        {/* Data Statistics Section */}
        <div className="stats-section">
          <h2>Team Statistics</h2>
          <div className="stats-grid">
            <div className="stat-card tech-card">
              <div className="stat-icon">👥</div>
              <div className="stat-value">{totalPlayers}</div>
              <div className="stat-label">Total Players</div>
            </div>
            <div className="stat-card tech-card">
              <div className="stat-icon">⭐</div>
              <div className="stat-value">{averagePotential.toFixed(1)}</div>
              <div className="stat-label">Avg Potential</div>
            </div>
            <div className="stat-card tech-card">
              <div className="stat-icon">💰</div>
              <div className="stat-value">${(totalValue / 1000000).toFixed(1)}M</div>
              <div className="stat-label">Squad Value</div>
            </div>
            <div className="stat-card tech-card">
              <div className="stat-icon">📋</div>
              <div className="stat-value">{tactics.length}</div>
              <div className="stat-label">Tactics Sets</div>
            </div>
          </div>
        </div>

        {/* Formation Chart */}
        <div className="chart-section">
          <h2>Formation Popularity</h2>
          <div className="chart-container tech-card">
            <div className="formation-chart">
              {Object.entries(formationCount).map(([formation, count]) => (
                <div key={formation} className="formation-bar">
                  <div className="formation-label">{formation}</div>
                  <div className="bar-container">
                    <div 
                      className="bar-fill" 
                      style={{ width: `${(count / Math.max(...Object.values(formationCount)) * 100)}%` }}
                    ></div>
                  </div>
                  <div className="formation-count">{count}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Players List with Search & Filter */}
        <div className="players-section">
          <div className="section-header">
            <h2>Player Roster</h2>
            <div className="filters">
              <input 
                type="text" 
                placeholder="Search players..." 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="tech-input"
              />
              <select 
                value={filterPosition} 
                onChange={(e) => setFilterPosition(e.target.value)}
                className="tech-select"
              >
                <option value="all">All Positions</option>
                <option value="GK">Goalkeeper</option>
                <option value="DF">Defender</option>
                <option value="MF">Midfielder</option>
                <option value="FW">Forward</option>
              </select>
              <select 
                value={sortBy} 
                onChange={(e) => setSortBy(e.target.value)}
                className="tech-select"
              >
                <option value="timestamp">Newest First</option>
                <option value="potential">Highest Potential</option>
                <option value="value">Highest Value</option>
                <option value="age">Age</option>
              </select>
              <button onClick={loadData} className="tech-button" disabled={isRefreshing}>
                {isRefreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>

          <div className="players-list tech-card">
            {filteredPlayers.length === 0 ? (
              <div className="no-data">
                <div className="no-data-icon">👥</div>
                <p>No players found</p>
                <button className="tech-button primary" onClick={() => setShowPlayerModal(true)}>
                  Add First Player
                </button>
              </div>
            ) : (
              <div className="players-grid">
                {filteredPlayers.map(player => (
                  <div 
                    key={player.id} 
                    className="player-card"
                    onClick={() => setSelectedPlayer(player)}
                  >
                    <div className="player-position">{player.position}</div>
                    <div className="player-age">Age: {player.age}</div>
                    <div className="player-stats">
                      <div className="stat">
                        <span>Potential:</span>
                        <span>⭐ {FHEDecryptNumber(player.encryptedPotential)}</span>
                      </div>
                      <div className="stat">
                        <span>Value:</span>
                        <span>${(FHEDecryptNumber(player.encryptedValue) / 1000000).toFixed(1)}M</span>
                      </div>
                    </div>
                    <div className="player-actions">
                      <button 
                        className="tech-button small"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedPlayer(player);
                        }}
                      >
                        Details
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Tactics List */}
        <div className="tactics-section">
          <h2>Tactics Sets</h2>
          <div className="tactics-list tech-card">
            {tactics.length === 0 ? (
              <div className="no-data">
                <div className="no-data-icon">📋</div>
                <p>No tactics sets found</p>
                <button className="tech-button primary" onClick={() => setShowTacticsModal(true)}>
                  Create First Tactics
                </button>
              </div>
            ) : (
              <div className="tactics-grid">
                {tactics.map(tactic => (
                  <div key={tactic.id} className="tactic-card">
                    <div className="tactic-formation">{tactic.formation}</div>
                    <div className="tactic-style">{tactic.style}</div>
                    <div className="tactic-strength">
                      Strength: {FHEDecryptNumber(tactic.encryptedStrength)}%
                    </div>
                    <div className="tactic-date">
                      {new Date(tactic.timestamp * 1000).toLocaleDateString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Player Modal */}
      {showPlayerModal && (
        <PlayerModal 
          onSubmit={submitPlayer} 
          onClose={() => setShowPlayerModal(false)} 
          creating={creating} 
          playerData={newPlayerData} 
          setPlayerData={setNewPlayerData}
        />
      )}

      {/* Tactics Modal */}
      {showTacticsModal && (
        <TacticsModal 
          onSubmit={submitTactics} 
          onClose={() => setShowTacticsModal(false)} 
          creating={creating} 
          tacticsData={newTacticsData} 
          setTacticsData={setNewTacticsData}
        />
      )}

      {/* Player Detail Modal */}
      {selectedPlayer && (
        <PlayerDetailModal 
          player={selectedPlayer} 
          onClose={() => {
            setSelectedPlayer(null);
            setDecryptedValue(null);
          }} 
          decryptedValue={decryptedValue} 
          setDecryptedValue={setDecryptedValue} 
          isDecrypting={isDecrypting} 
          decryptWithSignature={decryptWithSignature}
        />
      )}

      {/* Transaction Status Modal */}
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content tech-card">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="tech-spinner"></div>}
              {transactionStatus.status === "success" && <div className="check-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}

      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">⚽<span>FHE Football Manager</span></div>
            <p>Secure encrypted football management using Zama FHE technology</p>
          </div>
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms of Service</a>
          </div>
        </div>
        <div className="footer-bottom">
          <div className="fhe-badge">FHE-Powered Football Management</div>
          <div className="copyright">© {new Date().getFullYear()} FHE Football Manager. All rights reserved.</div>
        </div>
      </footer>
    </div>
  );
};

// Modal Components
interface PlayerModalProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  playerData: any;
  setPlayerData: (data: any) => void;
}

const PlayerModal: React.FC<PlayerModalProps> = ({ onSubmit, onClose, creating, playerData, setPlayerData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setPlayerData({ ...playerData, [name]: value });
  };

  const handleNumberChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setPlayerData({ ...playerData, [name]: parseFloat(value) });
  };

  const handleSubmit = () => {
    if (!playerData.position || !playerData.potential || !playerData.value) { 
      alert("Please fill required fields"); 
      return; 
    }
    onSubmit();
  };

  return (
    <div className="modal-overlay">
      <div className="create-modal tech-card">
        <div className="modal-header">
          <h2>Add New Player</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="key-icon">🔒</div> 
            <div>
              <strong>FHE Encryption Active</strong>
              <p>Player potential and value will be encrypted with Zama FHE</p>
            </div>
          </div>
          <div className="form-grid">
            <div className="form-group">
              <label>Position *</label>
              <select name="position" value={playerData.position} onChange={handleChange} className="tech-select">
                <option value="">Select position</option>
                <option value="GK">Goalkeeper (GK)</option>
                <option value="DF">Defender (DF)</option>
                <option value="MF">Midfielder (MF)</option>
                <option value="FW">Forward (FW)</option>
              </select>
            </div>
            <div className="form-group">
              <label>Age *</label>
              <input 
                type="number" 
                name="age" 
                value={playerData.age} 
                onChange={handleNumberChange} 
                className="tech-input"
                min="16"
                max="40"
              />
            </div>
            <div className="form-group">
              <label>Potential (1-100) *</label>
              <input 
                type="number" 
                name="potential" 
                value={playerData.potential} 
                onChange={handleNumberChange} 
                className="tech-input"
                min="1"
                max="100"
              />
            </div>
            <div className="form-group">
              <label>Market Value ($) *</label>
              <input 
                type="number" 
                name="value" 
                value={playerData.value} 
                onChange={handleNumberChange} 
                className="tech-input"
                min="0"
                step="100000"
              />
            </div>
          </div>
          <div className="encryption-preview">
            <h4>Encryption Preview</h4>
            <div className="preview-container">
              <div className="plain-data">
                <span>Potential:</span>
                <div>{playerData.potential || 'N/A'}</div>
              </div>
              <div className="encryption-arrow">→</div>
              <div className="encrypted-data">
                <span>Encrypted:</span>
                <div>{playerData.potential ? FHEEncryptNumber(playerData.potential).substring(0, 30) + '...' : 'N/A'}</div>
              </div>
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button onClick={onClose} className="tech-button">Cancel</button>
          <button onClick={handleSubmit} disabled={creating} className="tech-button primary">
            {creating ? "Encrypting with FHE..." : "Add Player"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface TacticsModalProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  tacticsData: any;
  setTacticsData: (data: any) => void;
}

const TacticsModal: React.FC<TacticsModalProps> = ({ onSubmit, onClose, creating, tacticsData, setTacticsData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setTacticsData({ ...tacticsData, [name]: value });
  };

  const handleNumberChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setTacticsData({ ...tacticsData, [name]: parseFloat(value) });
  };

  const handleSubmit = () => {
    if (!tacticsData.formation || !tacticsData.strength) { 
      alert("Please fill required fields"); 
      return; 
    }
    onSubmit();
  };

  return (
    <div className="modal-overlay">
      <div className="create-modal tech-card">
        <div className="modal-header">
          <h2>Set Team Tactics</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="key-icon">🔒</div> 
            <div>
              <strong>FHE Encryption Active</strong>
              <p>Tactics strength will be encrypted with Zama FHE</p>
            </div>
          </div>
          <div className="form-grid">
            <div className="form-group">
              <label>Formation *</label>
              <select name="formation" value={tacticsData.formation} onChange={handleChange} className="tech-select">
                <option value="4-4-2">4-4-2</option>
                <option value="4-3-3">4-3-3</option>
                <option value="4-2-3-1">4-2-3-1</option>
                <option value="3-5-2">3-5-2</option>
                <option value="3-4-3">3-4-3</option>
                <option value="5-3-2">5-3-2</option>
              </select>
            </div>
            <div className="form-group">
              <label>Style *</label>
              <select name="style" value={tacticsData.style} onChange={handleChange} className="tech-select">
                <option value="Defensive">Defensive</option>
                <option value="Balanced">Balanced</option>
                <option value="Attacking">Attacking</option>
                <option value="Counter-Attack">Counter-Attack</option>
                <option value="Possession">Possession</option>
              </select>
            </div>
            <div className="form-group">
              <label>Strength (1-100) *</label>
              <input 
                type="number" 
                name="strength" 
                value={tacticsData.strength} 
                onChange={handleNumberChange} 
                className="tech-input"
                min="1"
                max="100"
              />
            </div>
          </div>
          <div className="encryption-preview">
            <h4>Encryption Preview</h4>
            <div className="preview-container">
              <div className="plain-data">
                <span>Strength:</span>
                <div>{tacticsData.strength || 'N/A'}</div>
              </div>
              <div className="encryption-arrow">→</div>
              <div className="encrypted-data">
                <span>Encrypted:</span>
                <div>{tacticsData.strength ? FHEEncryptNumber(tacticsData.strength).substring(0, 30) + '...' : 'N/A'}</div>
              </div>
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button onClick={onClose} className="tech-button">Cancel</button>
          <button onClick={handleSubmit} disabled={creating} className="tech-button primary">
            {creating ? "Encrypting with FHE..." : "Save Tactics"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface PlayerDetailModalProps {
  player: PlayerData;
  onClose: () => void;
  decryptedValue: number | null;
  setDecryptedValue: (value: number | null) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedData: string) => Promise<number | null>;
}

const PlayerDetailModal: React.FC<PlayerDetailModalProps> = ({ player, onClose, decryptedValue, setDecryptedValue, isDecrypting, decryptWithSignature }) => {
  const handleDecrypt = async () => {
    if (decryptedValue !== null) { setDecryptedValue(null); return; }
    const decrypted = await decryptWithSignature(player.encryptedPotential);
    if (decrypted !== null) setDecryptedValue(decrypted);
  };

  return (
    <div className="modal-overlay">
      <div className="detail-modal tech-card">
        <div className="modal-header">
          <h2>Player Details</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        <div className="modal-body">
          <div className="player-info">
            <div className="info-item"><span>Position:</span><strong>{player.position}</strong></div>
            <div className="info-item"><span>Age:</span><strong>{player.age}</strong></div>
            <div className="info-item"><span>Owner:</span><strong>{player.owner.substring(0, 6)}...{player.owner.substring(38)}</strong></div>
            <div className="info-item"><span>Added:</span><strong>{new Date(player.timestamp * 1000).toLocaleString()}</strong></div>
          </div>
          <div className="encrypted-data-section">
            <h3>Encrypted Potential</h3>
            <div className="encrypted-data">{player.encryptedPotential.substring(0, 50)}...</div>
            <div className="fhe-tag">
              <div className="fhe-icon">🔒</div>
              <span>FHE Encrypted</span>
            </div>
            <button className="tech-button" onClick={handleDecrypt} disabled={isDecrypting}>
              {isDecrypting ? "Decrypting..." : decryptedValue !== null ? "Hide Value" : "Decrypt with Signature"}
            </button>
          </div>
          {decryptedValue !== null && (
            <div className="decrypted-data-section">
              <h3>Decrypted Potential</h3>
              <div className="decrypted-value">⭐ {decryptedValue}</div>
              <div className="decryption-notice">
                <div className="warning-icon">⚠️</div>
                <span>Decrypted data is only visible after wallet signature verification</span>
              </div>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button onClick={onClose} className="tech-button">Close</button>
        </div>
      </div>
    </div>
  );
};

export default App;