plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.example.myapplication"
    compileSdk {
        version = release(36)
    }

    defaultConfig {
        applicationId = "com.example.myapplication"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"

        buildConfigField("String", "ARION_API_KEY", "\"APPFACTORY_ARION_API_KEY\"")
        buildConfigField("String", "ARION_APP_ID", "\"APPFACTORY_ARION_APP_ID\"")
        buildConfigField("String", "ARION_BASE_URL", "\"https://arion.amiraligrr.ir/api/v1\"")
        buildConfigField("String", "ARION_REDIRECT_URI", "\"arion-com.example.myapplication://oauth/callback\"")
        buildConfigField("String", "ARION_OAUTH_CLIENT_ID", "\"APPFACTORY_ARION_CLIENT_ID\"")
        buildConfigField("String", "TAPSELL_APP_KEY", "\"\"")
        buildConfigField("String", "TAPSELL_BANNER_ZONE_ID", "\"\"")
        buildConfigField("String", "TAPSELL_NATIVE_ZONE_ID", "\"\"")
        buildConfigField("String", "TAPSELL_REWARDED_ZONE_ID", "\"\"")

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            optimization {
                enable = false
            }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(files("libs/arion-sdk.aar"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation("org.osmdroid:osmdroid-android:6.1.18")
    implementation("androidx.compose.material:material-icons-extended")
    testImplementation(libs.junit)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(libs.androidx.junit)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
    debugImplementation(libs.androidx.compose.ui.tooling)
}