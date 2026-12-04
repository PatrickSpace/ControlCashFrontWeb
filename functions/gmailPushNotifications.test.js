const assert = require("node:assert/strict");
const test = require("node:test");
const {gmailNotificationForDevice, scheduledNotification} =
  require("./gmailPushNotifications");

const event = {jobName: "gmail-sync", scheduleTime: "2026-12-04T21:00:00Z"};
const optedIn = {platform: "ios", scheduledGmailSync: true};
const legacy = {platform: "ios"};
const empty = {
  imported: 0, importedWithoutCategory: 0, importedWithAI: 0, pending: 0,
};

test("opted-in devices get a scheduled push with zero imports", () => {
  const notification = scheduledNotification(event, "account", {
    ...empty,
    status: "success",
  });

  assert.equal(
      gmailNotificationForDevice(optedIn, 0, notification), notification,
  );
  assert.equal(notification.data.destination, "gmail");
  assert.equal(notification.notification.body,
      "0 registradas · 0 pendientes · 0 registradas sin categoría · 0 con IA");
  assert.equal(gmailNotificationForDevice(legacy, 0, notification), null);
  assert.equal(gmailNotificationForDevice(optedIn, 1), null);
  assert.equal(gmailNotificationForDevice(legacy, 1, notification).data.type,
      "gmail-expenses-imported");
});

test("scheduled push includes transaction counts and AI provenance", () => {
  const {notification} = scheduledNotification(event, "account", {
    imported: 5,
    importedWithoutCategory: 1,
    importedWithAI: 2,
    pending: 2,
    status: "success",
  });
  assert.equal(notification.body,
      "5 registradas · 2 pendientes · 1 registrada sin categoría · 2 con IA");
});

test("scheduled push distinguishes partial and unknown results", () => {
  const results = [
    [{imported: 1, pending: 1, status: "partial"},
      /1 registrada · 1 pendiente.*\nResultados parciales/],
    [{pending: null, status: "failed"},
      /Pendientes sin verificar.*\nNo se pudo sincronizar Gmail/],
    [{pending: null, status: "reauthorization-required"},
      /Pendientes sin verificar.*\nVuelve a conectar/],
  ];
  for (const [result, pattern] of results) {
    const {notification} = scheduledNotification(event, "account", {
      ...empty,
      ...result,
    });
    assert.match(notification.body, pattern);
  }
});

test("APNs gets a stable identifier for retries of the same run", () => {
  const collapseId = (run, uid, imported) =>
    scheduledNotification(run, uid, {...empty, imported, status: "success"})
        .apns.headers["apns-collapse-id"];
  const first = collapseId(event, "account", 2);

  assert.equal(Buffer.byteLength(first), 64);
  assert.equal(collapseId({...event}, "account", 0), first);
  assert.notEqual(collapseId(event, "other-account", 2), first);
  const halfHourRun = {...event, jobName: "half-hour"};
  assert.notEqual(collapseId(halfHourRun, "account", 2), first);
  assert.notEqual(collapseId({...event, scheduleTime: "2026-12-05T00:00:00Z"},
      "account", 2), first);
});
