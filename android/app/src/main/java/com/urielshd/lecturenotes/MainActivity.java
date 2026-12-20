package com.urielshd.lecturenotes;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.urielshd.lecturenotes.recorder.BackgroundRecorderPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // רישום התוסף המקומי להקלטה ברקע — חייב לקרות לפני super.onCreate
        registerPlugin(BackgroundRecorderPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
