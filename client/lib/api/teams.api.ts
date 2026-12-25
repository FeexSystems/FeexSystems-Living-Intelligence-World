import '@tanstack/react-query';

const API_URL = import.meta.env.PROD
  ? window.location.origin
  : (window.location.origin || 'http://localhost:8080');

export const teamApi = {
  getTeams: async (token: string) => {
    const res = await fetch(`${API_URL}/api/teams`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Failed to fetch teams');
    return res.json();
  },
  getTeamActivity: async (token: string, teamId: string, page = 1, limit = 50) => {
    const res = await fetch(`${API_URL}/api/teams/${teamId}/activity?page=${page}&limit=${limit}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Failed to fetch team activity');
    return res.json();
  },
  createTeam: async (token: string, data: { name: string; description?: string }) => {
    const res = await fetch(`${API_URL}/api/teams`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(data)
    });
    if (!res.ok) throw new Error('Failed to create team');
    return res.json();
  },
  inviteMember: async (token: string, teamId: string, data: { email: string; role?: string }) => {
    const res = await fetch(`${API_URL}/api/teams/${teamId}/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(data)
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error?.message || 'Failed to send invitation');
    }
    return res.json();
  }
};
