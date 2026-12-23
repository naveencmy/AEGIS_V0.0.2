import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api/v1',
  timeout: 45000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('aegis_access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    return Promise.reject(error);
  }
);

export const endpoints = {
  health: () => api.get('/health'),

  // Auth
  login: (data) => api.post('/auth/login', data),
  refreshToken: (data) => api.post('/auth/refresh', data),
  
  // Devices & Ingestion
  uploadDevice: (formData) => api.post('/devices/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  listDevices: (params) => api.get('/devices', { params }),
  getDevice: (id) => api.get(`/devices/${id}`),
  analyzeDrift: (data) => api.post('/devices/drift', data),
  seedDemoDevices: () => api.post('/devices/seed-demo'),

  // Compliance Audits
  createAudit: (data) => api.post('/compliance/audit', data),
  getAudit: (id) => api.get(`/compliance/audit/${id}`),
  listAudits: (params) => api.get('/compliance/audits', { params }),
  complianceQuery: (data) => api.post('/compliance/query', data),

  // Phase 3 Exporters (Ed25519 Proof, Signed PDF, DISA STIG .ckl, NIST OSCAL, SARIF v2.1.0)
  exportProofBundle: (id) => api.get(`/exports/${id}/proof-bundle`),
  exportPdf: (id) => api.get(`/exports/${id}/pdf`, { responseType: 'blob' }),
  exportCkl: (id) => api.get(`/exports/${id}/ckl`, { responseType: 'blob' }),
  exportOscal: (id) => api.get(`/exports/${id}/oscal`),
  exportSarif: (id) => api.get(`/exports/${id}/sarif`),

  // Phase 3.5 Autonomous Ops Agent (Panic-Mode Triage & HITL Approval)
  opsTriage: (data) => api.post('/ops/triage', data),
  opsApprove: (data) => api.post('/ops/approve', data),

  // Blockchain Evidence Ledger
  listBlockchainBlocks: (params) => api.get('/blockchain/blocks', { params }),
  verifyAuditBlockchain: (auditId) => api.get(`/blockchain/verify/${auditId}`),
  anchorAudit: (auditId) => api.post(`/blockchain/anchor/${auditId}`),
  verifyChain: () => api.get('/blockchain/verify-chain'),

  // Regulatory Frameworks
  listFrameworks: () => api.get('/frameworks'),
  searchFrameworks: (params) => api.get('/frameworks/search', { params }),
};

export default api;
