const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("signbridgeDesktop", {
  isElectron: true,
  openOrFocusPatientScreen: (kioskId) =>
    ipcRenderer.invoke("signbridge:open-patient-screen", kioskId),
  closePatientScreen: () => ipcRenderer.invoke("signbridge:close-patient-screen"),
  getDisplaysInfo: () => ipcRenderer.invoke("signbridge:get-displays"),
})

