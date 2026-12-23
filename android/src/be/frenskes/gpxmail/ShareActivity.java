package be.frenskes.gpxmail;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Receives one or more shared GPX files, shows what was found, and opens the mail app with
 * Thijs' address, a subject, a short text and the files attached.
 */
public class ShareActivity extends Activity {
    private static final long MAX_BYTES = 40L * 1024 * 1024;
    private static final Locale NL = new Locale("nl", "BE");

    private static final class Item {
        File file;      // copy in cache/out, null when unusable
        Gpx gpx;
        String label;   // original file name
        String problem; // why it can't be sent, or null
    }

    private final List<Item> items = new ArrayList<>();
    private LinearLayout box;
    private EditText note;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        setTitle(R.string.share_label);
        box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        box.setPadding(pad, dp(8), pad, pad);
        ScrollView sv = new ScrollView(this);
        sv.addView(box);
        setContentView(sv, new ViewGroup.LayoutParams(dp(340), ViewGroup.LayoutParams.WRAP_CONTENT));

        ProgressBar pb = new ProgressBar(this);
        box.addView(pb);
        final Intent in = getIntent();
        new Thread(() -> {
            collect(in);
            runOnUiThread(this::render);
        }).start();
    }

    // ------------------------------------------------------------------ reading the share
    private void collect(Intent in) {
        File out = GpxProvider.outDir(this);
        File[] old = out.listFiles();
        if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
            f.delete();

        List<Uri> uris = new ArrayList<>();
        String action = in.getAction();
        if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = in.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        } else {
            Uri u = in.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        }
        if (uris.isEmpty() && in.getClipData() != null) {
            ClipData cd = in.getClipData();
            for (int i = 0; i < cd.getItemCount(); i++) if (cd.getItemAt(i).getUri() != null) uris.add(cd.getItemAt(i).getUri());
        }
        for (Uri u : uris) items.add(fromUri(u, out));

        // Some apps share the GPX as text instead of as a file
        CharSequence text = in.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (uris.isEmpty() && text != null) {
            Item it = new Item();
            it.label = "gedeelde tekst";
            String s = text.toString();
            if (s.contains("<gpx")) {
                try {
                    File f = new File(out, "rit.gpx");
                    try (OutputStream os = new FileOutputStream(f)) { os.write(s.getBytes(StandardCharsets.UTF_8)); }
                    it.file = f;
                    check(it);
                } catch (Exception e) { it.problem = "Kon de tekst niet opslaan."; }
            } else if (s.trim().startsWith("http")) {
                it.problem = "Er werd een link gedeeld, geen GPX-bestand. Kies in de app de optie om de rit als GPX(-bestand) te delen of te exporteren.";
            } else {
                it.problem = "Er werd tekst gedeeld, geen GPX-bestand.";
            }
            items.add(it);
        }
    }

    private Item fromUri(Uri u, File out) {
        Item it = new Item();
        it.label = displayName(u);
        try (InputStream is = getContentResolver().openInputStream(u)) {
            if (is == null) throw new IllegalStateException();
            String safe = it.label.replaceAll("[^A-Za-z0-9._ -]+", "_").trim();
            if (safe.isEmpty()) safe = "rit";
            if (!safe.toLowerCase(Locale.ROOT).endsWith(".gpx")) safe = safe.replaceAll("\\.[A-Za-z0-9]{1,5}$", "") + ".gpx";
            File f = unique(out, safe);
            long n = 0;
            byte[] buf = new byte[64 * 1024];
            try (OutputStream os = new FileOutputStream(f)) {
                int r;
                while ((r = is.read(buf)) > 0) {
                    n += r;
                    if (n > MAX_BYTES) throw new IllegalStateException("te groot");
                    os.write(buf, 0, r);
                }
            }
            it.file = f;
            check(it);
        } catch (SecurityException e) {
            it.problem = "Geen toegang tot dit bestand. Deel het opnieuw vanuit de app.";
        } catch (Exception e) {
            it.problem = "te groot".equals(e.getMessage()) ? "Bestand is te groot (meer dan 40 MB)." : "Kon dit bestand niet lezen.";
        }
        return it;
    }

    private void check(Item it) {
        it.gpx = Gpx.read(it.file);
        if (!it.gpx.isGpx) it.problem = "Dit is geen GPX-bestand.";
        else if (it.gpx.points < 20) it.problem = "Er staat geen (of bijna geen) opgenomen route in dit bestand.";
        // a planned route without times is allowed to be sent, but gets a warning in render()
        if (it.problem != null) { //noinspection ResultOfMethodCallIgnored
            it.file.delete(); it.file = null; }
    }

    private String displayName(Uri u) {
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (Exception ignored) { }
        String last = u.getLastPathSegment();
        return last != null ? last : "rit.gpx";
    }

    private static File unique(File dir, String name) {
        File f = new File(dir, name);
        int i = 2;
        while (f.exists()) f = new File(dir, name.replaceAll("\\.gpx$", "") + "_" + (i++) + ".gpx");
        return f;
    }

    // ------------------------------------------------------------------ screen
    private void render() {
        box.removeAllViews();
        List<Item> ok = usable();
        if (items.isEmpty()) {
            box.addView(text("Er werd niets gedeeld dat deze app kan gebruiken. Deel een GPX-bestand vanuit Routes, Strava, Garmin of je Bestanden-app.", 15, false));
            box.addView(buttons(null));
            return;
        }
        box.addView(text(ok.size() == 1 ? "Deze rit wordt naar Thijs gemaild:" : ok.isEmpty() ? "Hier kan geen mail van gemaakt worden:" : ok.size() + " ritten worden naar Thijs gemaild:", 15, true));
        for (Item it : items) {
            LinearLayout card = new LinearLayout(this);
            card.setOrientation(LinearLayout.VERTICAL);
            card.setPadding(dp(12), dp(10), dp(12), dp(10));
            card.setBackgroundColor(it.problem == null ? Color.parseColor("#FFF3EC") : Color.parseColor("#FDECEC"));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.topMargin = dp(10);
            card.setLayoutParams(lp);
            card.addView(text(it.gpx != null && it.gpx.name != null ? it.gpx.name : it.label, 16, true));
            if (it.problem != null) {
                card.addView(text(it.label + "\n" + it.problem, 14, false));
            } else {
                card.addView(text(summary(it.gpx), 14, false));
                if (!it.gpx.isRecording())
                    card.addView(text("⚠ Dit bestand heeft geen tijden: het lijkt een geplande route, geen opgenomen rit. Stuur liefst de opname.", 13, false));
            }
            box.addView(card);
        }
        if (!ok.isEmpty()) {
            TextView l = text("Opmerking voor Thijs (optioneel)", 14, false);
            l.setPadding(0, dp(14), 0, dp(4));
            box.addView(l);
            note = new EditText(this);
            note.setHint("bv. de rit van zondag met de lange koffiestop");
            note.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
            note.setMinLines(2);
            box.addView(note);
        }
        box.addView(buttons(ok.isEmpty() ? null : (View v) -> sendMail(ok)));
    }

    private View buttons(View.OnClickListener send) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.END);
        row.setPadding(0, dp(14), 0, 0);
        Button cancel = new Button(this);
        cancel.setText(send == null ? "Sluiten" : "Annuleren");
        cancel.setOnClickListener(v -> finish());
        row.addView(cancel);
        if (send != null) {
            Button mail = new Button(this);
            mail.setText("Mail openen");
            mail.setOnClickListener(send);
            row.addView(mail);
        }
        return row;
    }

    private List<Item> usable() {
        List<Item> ok = new ArrayList<>();
        for (Item it : items) if (it.problem == null && it.file != null) ok.add(it);
        return ok;
    }

    private String summary(Gpx g) {
        StringBuilder sb = new StringBuilder();
        if (g.start != null) {
            sb.append(new SimpleDateFormat("EEEE d MMMM yyyy, 'vertrek' HH:mm", NL).format(g.start)).append('\n');
        }
        sb.append(String.format(NL, "%.1f km", g.meters / 1000));
        if (g.start != null && g.end != null) {
            long min = (g.end.getTime() - g.start.getTime()) / 60000;
            sb.append(String.format(NL, " · %du%02d onderweg", min / 60, min % 60));
        }
        return sb.toString();
    }

    // ------------------------------------------------------------------ the mail
    private void sendMail(List<Item> ok) {
        ArrayList<Uri> uris = new ArrayList<>();
        for (Item it : ok) uris.add(GpxProvider.uriFor(it.file));

        String subject;
        Gpx first = ok.get(0).gpx;
        if (ok.size() == 1) {
            String when = first.start != null ? " (" + new SimpleDateFormat("d MMM yyyy", NL).format(first.start) + ")" : "";
            subject = "Ontbrekende rit: " + (first.name != null ? first.name : ok.get(0).label) + when;
        } else {
            subject = "Ontbrekende ritten (" + ok.size() + ")";
        }
        StringBuilder body = new StringBuilder("Hoi Thijs,\n\n");
        body.append(ok.size() == 1 ? "Deze groepsrit ontbreekt in het ritten-overzicht; het GPX-bestand zit in de bijlage:\n\n"
                : "Deze groepsritten ontbreken in het ritten-overzicht; de GPX-bestanden zitten in de bijlage:\n\n");
        for (Item it : ok) {
            body.append("• ").append(it.gpx.name != null ? it.gpx.name : it.label).append('\n')
                .append("  ").append(summary(it.gpx).replace("\n", "\n  ")).append('\n')
                .append("  bestand: ").append(it.file.getName()).append("\n\n");
        }
        String n = note != null ? note.getText().toString().trim() : "";
        if (!n.isEmpty()) body.append("Opmerking: ").append(n).append("\n\n");
        body.append("(verstuurd met de Frenskes GPX-app)\n");

        Intent send = new Intent(ok.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE);
        send.setType("application/gpx+xml");
        send.putExtra(Intent.EXTRA_EMAIL, new String[]{Config.EMAIL});
        send.putExtra(Intent.EXTRA_SUBJECT, subject);
        send.putExtra(Intent.EXTRA_TEXT, body.toString());
        if (ok.size() == 1) send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
        else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
        ClipData clip = ClipData.newRawUri("", uris.get(0));
        for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
        send.setClipData(clip);
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

        // only mail apps: the selector limits the choice to apps that handle mailto:
        Intent mailOnly = new Intent(send);
        mailOnly.setSelector(new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:")));
        try {
            startActivity(mailOnly);
        } catch (ActivityNotFoundException e) {
            try {
                startActivity(Intent.createChooser(send, "Versturen met…"));
            } catch (ActivityNotFoundException e2) {
                Toast.makeText(this, "Geen mailapp gevonden op deze telefoon.", Toast.LENGTH_LONG).show();
                return;
            }
        }
        finish();
    }

    // ------------------------------------------------------------------ helpers
    private TextView text(String s, int sp, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(Color.parseColor("#191919"));
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(2), 0, dp(2));
        return t;
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }
}
