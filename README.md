# NYXEN

## Render with external PostgreSQL

Connect the main branch as a Docker web service. Set DATABASE_URL to your provider's PostgreSQL connection string including its TLS options. Set ADMIN_EMAIL and ADMIN_PASSWORD (12 or more characters). Use the secret settings in Render. Render supplies RENDER_EXTERNAL_URL automatically. Remove a stale PUBLIC_URL or set it to your exact custom HTTPS origin without a trailing slash.

The app creates its tables and seeds the three catalog products on first startup. Use a dedicated empty database. Existing local accounts, reviews and orders are not copied. The database must remain available independently of the web service. No disk or DB_PATH is needed. Omit Razorpay keys for the production preview. Render Free blocks Gmail SMTP, so leave Gmail credentials unset there.

## Local development

Run npm ci. Configure DATABASE_URL for a separate development database. Integration tests use disposable in-memory PostgreSQL via PGlite and do not connect to the hosted database.

Run node --env-file=.env server.mjs with Node 26. Open http://localhost:3000 or the configured PORT. Run node test.mjs for isolated tests.

## UPI only

Local checkout requires RAZORPAY_KEY_ID starting with rzp_test_ and RAZORPAY_KEY_SECRET. Use success@razorpay for a simulated UPI payment. No real payments or shipments occur. Test orders leave inventory and carts intact. Historical orders remain visible.

Production UPI requires a live Razorpay account with automatic capture and UPI enabled. Set RAZORPAY_KEY_ID (rzp_live_ prefix) and its matching RAZORPAY_KEY_SECRET in Render. Missing keys or a test ID leave checkout disabled. Run node test.mjs --live-mock for a simulated production checkout.

The app checks captured payments against the order and total on return, on order views, and periodically while running. Stock is allocated after capture. Monitor Admin for paid stock issues and manually resolve them with the customer or refund through Razorpay. Refunds are not synced automatically. Keep .env and database credentials private. Shipping is ₹80 or free above ₹2,000.

The administrator email is a site login. The password comes from ADMIN_PASSWORD. Changing the email in .env alone would provision a second admin, so rename the database account as well. Customer inquiries use the separate mailto link in nyxen.html.

## Confirmation email

Install dependencies with npm ci. Set GMAIL_USER and GMAIL_APP_PASSWORD in .env and restart. Use a Google app password for the sending mailbox, never the normal account password. Keep both the database and .env private. After Razorpay confirms a captured UPI payment, the store emails the registered account address. Sandbox messages are real emails, so use an address you control. No email is sent for unpaid orders. Orders confirmed without sender credentials do not send retroactively. Check My orders or Admin for email status. Sent means Gmail accepted the message. Temporary failures retry up to five times. Local tests use a mock mail transport.
