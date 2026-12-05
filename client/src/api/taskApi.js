import api from './axiosInstance';

export const taskApi = {
  // Workspace tasks
  getWorkspaceTasks: (workspaceId, params) => api.get(`/tasks/workspace/${workspaceId}`, { params }),
  getTaskById: (id) => api.get(`/tasks/${id}`),
  createTask: (workspaceId, data) => api.post(`/tasks/workspace/${workspaceId}`, data),
  aiGenerateTasks: (workspaceId, { mode, file, raw_text, prompt, max_tasks }) => {
    if (file) {
      const fd = new FormData();
      fd.append('mode', mode);
      fd.append('file', file);
      if (raw_text) fd.append('raw_text', raw_text);
      if (prompt) fd.append('prompt', prompt);
      if (max_tasks) fd.append('max_tasks', String(max_tasks));
      return api.post(`/tasks/workspace/${workspaceId}/ai-generate`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 95000,
      });
    }
    return api.post(
      `/tasks/workspace/${workspaceId}/ai-generate`,
      { mode, raw_text, prompt, max_tasks },
      { timeout: 95000 }
    );
  },
  bulkCreateTasks: (workspaceId, tasks) => api.post(`/tasks/workspace/${workspaceId}/bulk`, { tasks }),
  updateTask: (id, data) => api.put(`/tasks/${id}`, data),
  deleteTask: (id) => api.delete(`/tasks/${id}`),
  reviewTask: (id, data) => api.put(`/tasks/${id}/review`, data),
  // Nộp sản phẩm (link/file/ghi chú) và gửi duyệt
  submitTask: (id, data) => api.post(`/tasks/${id}/submissions`, data),

  // Sub-tasks
  addSubTask: (taskId, title) => api.post(`/tasks/${taskId}/subtasks`, { title }),
  updateSubTask: (taskId, subId, data) => api.put(`/tasks/${taskId}/subtasks/${subId}`, data),
  deleteSubTask: (taskId, subId) => api.delete(`/tasks/${taskId}/subtasks/${subId}`),

  // Tệp / liên kết tài liệu đính kèm (kind: 'FILE' | 'LINK')
  addAttachment: (taskId, data) => api.post(`/tasks/${taskId}/attachments`, data),
  deleteAttachment: (taskId, attId) => api.delete(`/tasks/${taskId}/attachments/${attId}`),

  // Comments
  addComment: (taskId, content) => api.post(`/tasks/${taskId}/comments`, { content }),
  deleteComment: (taskId, commentId) => api.delete(`/tasks/${taskId}/comments/${commentId}`),
};
