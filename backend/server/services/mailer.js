// Email to the Owners: reply notices, the evening summary, alerts and the reminder.
// Without SMTP_URL nothing is sent and the message is noted in the log instead.
export function createMailer(config) {
  if (!config.smtpUrl) {
    return {
      enabled: false,
      async send({ to, subject }) {
        const list = [].concat(to).filter(Boolean);
        if (list.length) console.log(`[mail] not sent, SMTP_URL is not set: "${subject}" to ${list.length} ${list.length === 1 ? 'person' : 'people'}`);
      },
    };
  }
  let transport = null;
  return {
    enabled: true,
    async send({ to, subject, text }) {
      const list = [].concat(to).filter(Boolean);
      if (!list.length) return;
      if (!transport) {
        const { default: nodemailer } = await import('nodemailer');
        transport = nodemailer.createTransport(config.smtpUrl);
      }
      await transport.sendMail({ from: config.mailFrom, to: list, subject, text });
    },
  };
}
