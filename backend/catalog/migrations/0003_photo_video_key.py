from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("catalog", "0002_photo_favorite")]
    operations = [
        migrations.AddField(
            model_name="photo",
            name="video_key",
            field=models.CharField(max_length=255, blank=True, default=""),
        ),
    ]
