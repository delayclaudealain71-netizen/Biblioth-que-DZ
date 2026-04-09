import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import nodemailer from "nodemailer";

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // API Routes
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", database: "firestore" });
  });

  app.post("/api/send-reminder", async (req, res) => {
    const { borrowerName, borrowerEmail, bookTitle, loanDate } = req.body;

    if (!borrowerName || !bookTitle || !loanDate) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const smtpConfig = {
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || "587"),
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    };

    if (!smtpConfig.host || !smtpConfig.auth.user || !smtpConfig.auth.pass) {
      return res.status(503).json({ 
        error: "SMTP configuration is missing. Please configure SMTP_HOST, SMTP_USER, and SMTP_PASS in secrets." 
      });
    }

    const transporter = nodemailer.createTransport(smtpConfig);

    try {
      const adminEmail = "planet.ne@digitalizers.ch";
      const fromEmail = process.env.SMTP_FROM || smtpConfig.auth.user;

      // 1. Email to Admin
      await transporter.sendMail({
        from: fromEmail,
        to: adminEmail,
        subject: `[RAPPEL] Retard d'emprunt - ${borrowerName}`,
        text: `L'emprunteur ${borrowerName} a dépassé la date de l'emprunt pour le livre "${bookTitle}".\nDate de l'emprunt: ${loanDate}.\nEmail de l'emprunteur: ${borrowerEmail || 'Non renseigné'}.`,
        html: `
          <h3>Retard d'emprunt détecté</h3>
          <p>L'emprunteur <strong>${borrowerName}</strong> a dépassé la date de l'emprunt.</p>
          <ul>
            <li><strong>Livre:</strong> ${bookTitle}</li>
            <li><strong>Date de l'emprunt:</strong> ${loanDate}</li>
            <li><strong>Email de l'emprunteur:</strong> ${borrowerEmail || 'Non renseigné'}</li>
          </ul>
        `
      });

      // 2. Email to Borrower (if email exists)
      if (borrowerEmail) {
        await transporter.sendMail({
          from: fromEmail,
          to: borrowerEmail,
          subject: `Rappel : Retard de retour de livre - ${bookTitle}`,
          text: `Bonjour ${borrowerName},\n\nNous vous informons que vous avez dépassé la date de retour prévue pour le livre "${bookTitle}" emprunté le ${loanDate}.\n\nMerci de bien vouloir le rapporter dans les plus brefs délais.\n\nCordialement,\nLa Bibliothèque.`,
          html: `
            <div style="font-family: sans-serif; padding: 20px; color: #333;">
              <h2 style="color: #5A5A40;">Rappel de retour de livre</h2>
              <p>Bonjour <strong>${borrowerName}</strong>,</p>
              <p>Nous vous informons que vous avez dépassé la date de retour prévue pour le livre :</p>
              <div style="background: #F5F5F0; padding: 15px; border-radius: 10px; margin: 20px 0;">
                <p style="margin: 0;"><strong>Livre :</strong> ${bookTitle}</p>
                <p style="margin: 5px 0 0 0;"><strong>Date d'emprunt :</strong> ${loanDate}</p>
              </div>
              <p>Merci de bien vouloir le rapporter dans les plus brefs délais.</p>
              <p>Cordialement,<br/>L'équipe de la Bibliothèque.</p>
            </div>
          `
        });
      }

      res.json({ success: true, message: "Emails envoyés avec succès" });
    } catch (error) {
      console.error("Email sending error:", error);
      res.status(500).json({ error: "Failed to send emails", details: error instanceof Error ? error.message : String(error) });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
