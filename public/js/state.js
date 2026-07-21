import { get, post } from "./api.js";

const listeners = new Set();
const state = {
  session: { authenticated: false, actor: null, role: null },
  route: { name: "overview" },
  loading: true,
  error: null,
  room: null,
  racks: [],
  alarms: [],
  topologyPower: null,
  config: null,
  selectedRack: null,
  selectedDeviceTopology: null,
};

function notify() {
  for (const listener of listeners) listener(getState());
}

function assign(patch) {
  Object.assign(state, patch);
  notify();
}

export function getState() {
  return state;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setRoute(name, id = null) {
  assign({ route: { name, id }, error: null, selectedDeviceTopology: null });
}

export async function refreshRoom() {
  assign({ loading: true, error: null });
  try {
    const [room, racks, alarms, topologyPower, config] = await Promise.all([
      get("/api/room"),
      get("/api/racks"),
      get("/api/alarms"),
      get("/api/topology/power"),
      get("/api/config/status"),
    ]);
    assign({ room, racks: racks.items, alarms: alarms.items, topologyPower, config, loading: false });
  } catch (error) {
    assign({ loading: false, error });
    throw error;
  }
}

export async function loadRack(id) {
  assign({ loading: true, selectedRack: null, selectedDeviceTopology: null });
  try {
    const selectedRack = await get(`/api/racks/${encodeURIComponent(id)}`);
    assign({ selectedRack, loading: false });
  } catch (error) {
    assign({ loading: false, error });
  }
}

export async function loadDeviceTopology(id) {
  try {
    const selectedDeviceTopology = await get(`/api/topology/devices/${encodeURIComponent(id)}`);
    assign({ selectedDeviceTopology });
  } catch (error) {
    assign({ error });
  }
}

export async function login(username, password) {
  const session = await post("/api/auth/login", { username, password });
  assign({ session, route: { name: "overview" } });
  await refreshRoom();
}

export async function logout() {
  await post("/api/auth/logout");
  assign({
    session: { authenticated: false, actor: null, role: null },
    room: null,
    racks: [],
    alarms: [],
    selectedRack: null,
  });
}

export async function bootstrap() {
  try {
    const session = await get("/api/auth/session");
    assign({ session, loading: false });
    if (session.authenticated) await refreshRoom();
  } catch (error) {
    assign({ loading: false, error });
  }
}
