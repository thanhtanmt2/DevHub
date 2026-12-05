import api from './axiosInstance';

export const adminApi = {
  // Stats
  getStats: () => api.get('/admin/stats'),
  getDashboard: () => api.get('/admin/dashboard'),

  // Users
  getUsers: () => api.get('/admin/users'),
  toggleUserStatus: (id) => api.put(`/admin/users/${id}/toggle-status`),
  activateUser: (id) => api.put(`/admin/users/${id}/activate`),
  assignRole: (id, role) => api.put(`/admin/users/${id}/role`, { role }),
  
  // Candidates
  searchCandidates: (params) => api.get('/admin/candidates', { params }),
  getCandidateProfile: (id) => api.get(`/admin/candidates/${id}`),
  toggleSaveCandidate: (id) => api.post(`/admin/candidates/${id}/save`),

  // Payments
  getPayments: () => api.get('/admin/payments'),
  getPayableMembers: () => api.get('/admin/payments/members'),
  createPayment: (data) => api.post('/admin/payments', data),
  createBatchProjectPayments: (workspace_id) => api.post('/admin/payments/batch-project', { workspace_id }),
  remindBankInfo: (workspace_member_id) => api.post('/admin/payments/remind-bank-info', { workspace_member_id }),
  updatePayment: (id, data) => api.put(`/admin/payments/${id}`, data),
  deletePayment: (id) => api.delete(`/admin/payments/${id}`),
  processPayment: (id, data) => api.put(`/admin/payments/${id}/process`, data),
  updatePaymentProof: (id, proof_image_url) => api.put(`/admin/payments/${id}/proof`, { proof_image_url }),
  
  // Evaluation
  evaluateCandidate: (workspaceId, memberId, data) => api.post(`/admin/workspaces/${workspaceId}/members/${memberId}/evaluate`, data),
  // Chấm điểm năng lực cả dự án sau khi đóng dự án
  getProjectEvaluations: (projectId) => api.get(`/admin/projects/${projectId}/evaluations`),
  saveProjectEvaluations: (projectId, evaluations) => api.post(`/admin/projects/${projectId}/evaluations`, { evaluations }),
  
  // Jobs moderation
  getJobs: (params) => api.get('/admin/jobs', { params }),
  approveJob: (id) => api.put(`/admin/jobs/${id}/approve`),
  rejectJob: (id, data) => api.put(`/admin/jobs/${id}/reject`, data),

  // Company verification
  getCompanies: (params) => api.get('/admin/companies', { params }),
  verifyCompany: (id, data) => api.put(`/admin/companies/${id}/verify`, data),

  // Export reports (blob)
  exportPayments: () => api.get('/admin/export/payments', { responseType: 'blob' }),
  exportEvaluations: () => api.get('/admin/export/evaluations', { responseType: 'blob' }),
  exportApplications: () => api.get('/admin/export/applications', { responseType: 'blob' }),
};
