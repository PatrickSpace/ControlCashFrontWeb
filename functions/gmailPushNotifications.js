/* eslint-disable require-jsdoc */
const {createHash} = require("node:crypto");

function importNotification(imported) {
  const body = imported === 1 ? "Se importó 1 gasto nuevo desde Gmail." :
    `Se importaron ${imported} gastos nuevos desde Gmail.`;

  return {
    data: {
      destination: "transactions",
      importedCount: String(imported),
      type: "gmail-expenses-imported",
    },
    notification: {body, title: "ControlCash"},
  };
}

function scheduledNotification(event, uid, result) {
  const {status, imported, importedWithoutCategory, importedWithAI, pending} =
    result;
  const registered = imported === 1 ? "1 registrada" :
    `${imported} registradas`;
  const waiting = pending === null ? "Pendientes sin verificar" :
    pending === 1 ? "1 pendiente" : `${pending} pendientes`;
  const uncategorized = importedWithoutCategory === 1 ?
    "1 registrada sin categoría" :
    `${importedWithoutCategory} registradas sin categoría`;
  let body = [registered, waiting, uncategorized, `${importedWithAI} con IA`]
      .join(" · ");
  if (status === "reauthorization-required") {
    body += "\nVuelve a conectar Gmail en Correos.";
  } else if (status === "failed") {
    body += "\nNo se pudo sincronizar Gmail. Revisa la conexión en Correos.";
  } else if (status === "partial") {
    body += "\nResultados parciales. Algunos correos quedaron sin verificar.";
  }

  const collapseId = createHash("sha256")
      .update(JSON.stringify([event.jobName, event.scheduleTime, uid]))
      .digest("hex");

  return {
    apns: {
      headers: {"apns-collapse-id": collapseId},
      payload: {aps: {sound: "default", threadId: "gmail-scheduled-sync"}},
    },
    data: {destination: "gmail", type: "gmail-scheduled-sync"},
    notification: {body, title: "Sincronización de Gmail"},
  };
}

function gmailNotificationForDevice(device, imported, scheduled = null) {
  if (device.platform === "ios" && device.scheduledGmailSync === true) {
    return scheduled;
  }

  if (imported === 0) return null;

  return {
    apns: {payload: {aps: {sound: "default"}}},
    ...importNotification(imported),
  };
}

module.exports = {gmailNotificationForDevice, scheduledNotification};
