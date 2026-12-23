package be.frenskes.gpxmail;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** Opened from the app icon: how to use it, plus a button to pick a GPX file saved on the phone. */
public class MainActivity extends Activity {
    private static final int PICK = 1;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(24);
        box.setPadding(pad, pad, pad, pad);

        box.addView(text("Frenskes GPX", 26, true));
        box.addView(text("Stuur een ontbrekende groepsrit naar Thijs, met het GPX-bestand al als bijlage.", 16, false));
        box.addView(text("Vanuit Routes", 18, true));
        box.addView(text("1. Open de opgenomen rit in Routes.\n"
                + "2. Tik op Delen (of Exporteren) en kies GPX als dat gevraagd wordt.\n"
                + "3. Kies in de lijst \"Rit naar Thijs mailen\".\n"
                + "4. Controleer, voeg eventueel een opmerking toe en tik op Mail openen.\n"
                + "5. Je mailapp opent met alles ingevuld: tik op Verzenden.", 15, false));
        box.addView(text("Vanuit Strava, Garmin, Komoot, …", 18, true));
        box.addView(text("Exporteer of download de rit als GPX en deel dat bestand op dezelfde manier, of kies het hieronder.", 15, false));

        Button pick = new Button(this);
        pick.setText("GPX-bestand kiezen…");
        pick.setOnClickListener(v -> {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            startActivityForResult(i, PICK);
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(16);
        box.addView(pick, lp);

        box.addView(text("Mails gaan naar " + Config.EMAIL + ". Versie " + Config.VERSION + ".", 12, false));

        ScrollView sv = new ScrollView(this);
        sv.addView(box);
        setContentView(sv);
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != PICK || res != RESULT_OK || data == null) return;
        Intent send;
        if (data.getClipData() != null && data.getClipData().getItemCount() > 1) {
            java.util.ArrayList<Uri> uris = new java.util.ArrayList<>();
            for (int i = 0; i < data.getClipData().getItemCount(); i++) uris.add(data.getClipData().getItemAt(i).getUri());
            send = new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            send.setClipData(data.getClipData());
        } else {
            Uri u = data.getData() != null ? data.getData() : data.getClipData().getItemAt(0).getUri();
            send = new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, u);
            send.setClipData(android.content.ClipData.newRawUri("", u));
        }
        send.setClass(this, ShareActivity.class);
        send.setType("application/gpx+xml");
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivity(send);
    }

    private TextView text(String s, int sp, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(bold ? Color.parseColor("#191919") : Color.parseColor("#444444"));
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(bold ? 16 : 4), 0, dp(4));
        return t;
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }
}
