package io.github.andrics.dogear;

import android.app.job.JobParameters;
import android.app.job.JobService;
import java.io.IOException;
import org.json.JSONException;

/** Looks for a newer version once a day, also while the app is closed. */
public class UpdateJob extends JobService {

    @Override
    public boolean onStartJob(JobParameters job) {
        new Thread(() -> {
            try {
                Releases.Offer offer = Releases.findNewer(this);
                if (offer != null) Notices.announce(this, offer.version);
            } catch (IOException | JSONException | RuntimeException e) {
                // It looks again tomorrow.
            }
            jobFinished(job, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters job) {
        return false;
    }
}
